import { useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { loadAutoApprove, myWorkflowHistory, myWorkflows, readChatFiles, runChatNote, type ChatReply, type MyWorkflow, type Often } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { useOpenGuide, useRunInChat } from '@/pages/MyWorkflowsPage'
import { emptyList, emptySchedule, fromCron, newestRequest } from '@/lib/guide'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import { CardShell, Disclosure, Docked } from '@/components/conversation/parts'
import { runBlock } from '@/api/myWorkflowsApi'
import { RunOutputs } from '@/components/myWorkflows/RunOutputs'
import { ReportProblemButton, reportOf } from '@/components/myWorkflows/ReportProblemButton'
import { SavedFile } from '@/components/myWorkflows/SavedFile'
import { OftenPicker, PopupFields, REMEMBER_NOTE, SENT_NOTE } from '@/components/myWorkflows/RunQuestion'
import { selectThread, useThreadStore } from '@/store/threadStore'
import { failedNote, startChatRun } from '@/lib/chatRun'
import { givenInputs } from '@/lib/runLog'
import { finishRun, useRunStore } from '@/store/runStore'
import { useRunQueue, type Queue } from '@/store/runQueue'
import { holdsTurn, requestStarting } from '@/lib/runQueue'
import { cutShort } from '@/lib/runMarks'
import { WorkflowForm } from '@/components/myWorkflows/WorkflowForm'
import { AssistantMessage } from '@/components/conversation/parts'
import { Button } from '@/components/ui/button'
import { useState } from 'react'
import { tourActive, useTourStore } from '@/store/tourStore'

/** What Conxa says back in a Chat-tab chat. It proposes: the person's button runs or schedules ("auto approve" presses it in ChatPage). */
export function RunReply({ reply, ts, itemId }: { reply: ChatReply; ts?: string; itemId: string }) {
  const qc = useQueryClient()
  const { chatId } = useParams()
  const openGuide = useOpenGuide()
  const runInChat = useRunInChat()
  const active = useRunStore((s) => s.active)
  // Once its run has worked, the summary below is the whole story: the card goes.
  const ran = useThreadStore((s) => selectThread(`chat:${chatId}`)(s).items.some((i) => i.for === itemId))
  // Only the newest request in a chat can start a run, and only for a while: an old filled-in form (a real issue,
  // a real payment) must not wait there for a stray click (UX-11).
  const newest = useThreadStore((s) => newestRequest(selectThread(`chat:${chatId}`)(s).items)?.id === itemId)
  const age = ts ? Date.now() - Date.parse(ts) : 0
  const stale = !newest || age > 12 * 3600_000
  const flows = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), staleTime: 5 * 60_000, retry: false })
  const history = useQuery({ queryKey: ['my-workflow-history'], queryFn: myWorkflowHistory, enabled: reply.tool === 'status' })
  const workflows = flows.data?.workflows ?? []
  const [values, setValues] = useState<Record<string, string>>(
    reply.tool === 'run' || reply.tool === 'schedule' ? reply.inputs : {},
  )

  const queue = useRunQueue((s) => s.queues[itemId])
  const [starting, setStarting] = useState(false)
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState('')
  const [pressedEmpty, setPressedEmpty] = useState(false)
  const touring = useTourStore(tourActive)   // the guide: only Run now can be used on this card

  if (reply.tool === 'list') {
    return <AssistantMessage ts={ts} text={workflows.length ? `Your workflows:\n${workflows.map((w) => w.name).join('\n')}` : 'Nothing has been shared with you yet.'} />
  }
  if (reply.tool === 'status') {
    const all = history.data?.runs ?? []
    const runs = all.slice(0, 5)
    return (
      <AssistantMessage
        ts={ts}
        text={runs.length
          ? [...runs.map((r) => `${r.name}: ${r.ok ? 'finished' : 'did not finish'}, ${new Date(r.at * 1000).toLocaleString()}`),
             ...(all.length > runs.length ? [`…and ${all.length - runs.length} earlier.`] : [])].join('\n')
          : 'Nothing has been run on this computer yet.'}
      />
    )
  }
  if (reply.tool === 'run_many') {
    if (flows.isPending) return <AssistantMessage ts={ts} text="Getting it ready…" />
    return <LineCard reply={reply} itemId={itemId} ts={ts} workflows={workflows} chatId={chatId} ran={ran} stale={stale} />
  }
  const found = reply.tool !== 'help' && workflows.find((w) => w.skill === reply.skill && w.workspace_id === reply.workspace_id)
  // Until the list is read, "I did not catch it" would be a guess, and the card would then jump under the pointer.
  if (reply.tool !== 'help' && flows.isPending) return <AssistantMessage ts={ts} text="Getting it ready…" />
  if (reply.tool === 'help' || !found) {
    return <AssistantMessage ts={ts} text={workflows.length
      ? `I did not catch which workflow you mean. Try its name, for example "Run Download GST returns for April". I can also list your workflows, tell you how recent runs went, or schedule one.${
          reply.tool === 'help' && reply.attached?.length ? ` I see you attached ${reply.attached.length === 1 ? reply.attached[0] : `${reply.attached.length} files`}. Nothing was run. Say which workflow to run it with.` : ''}`
      : 'Nothing has been shared with you yet, so there is nothing to run. Ask your admin to release a workflow to your group.'} />
  }
  if (queue && !ran) return <QueueProgress queue={queue} itemId={itemId} ts={ts} />
  // A request a newer one replaced, that never ran, leaves no empty "Run now" box behind (T-UX-03, T-UX-16).
  if (!newest && !ran && active?.chat?.itemId !== itemId && !cutShort(itemId)) return null
  const run = (inputs: Record<string, string>) => {
    // "Auto approve" is already starting this very request (reading its files): a second press must not run it twice (EZ-58).
    if (requestStarting(itemId)) return setProblem('This is already starting. Give it a moment.')
    if (chatId) startChatRun(qc, chatId, itemId, found, inputs)
  }
  const here = active?.chat?.itemId === itemId
  // Only a run still going, waiting for an answer or not yet summed up blocks another; any other is replaced (BUG-02).
  const blocked = holdsTurn(active)
  const empty = found.inputs.filter((i) => !i.optional && !values[i.name]?.trim())
  const missing = empty.length > 0
  const files = reply.files
  const guide = { workspace_id: found.workspace_id, skill: found.skill, chat_id: chatId }
  const scheduleIt = () => openGuide.mutate({ kind: 'schedule', ...guide, answers: { ...emptySchedule(), values,
    ...(reply.tool === 'schedule' && reply.cron ? fromCron(reply.cron, reply.when, new Date()) : {}) } })
  const loadChat = ({ chat_id }: { chat_id: string }) => void useThreadStore.getState().load(`chat:${chat_id}`)
  const read = async () => {
    setReading(true)
    setProblem('')
    try {
      const got = await readChatFiles(found, files?.paths ?? [])
      setValues((have) => ({ ...got.values, ...have }))
      if (!Object.keys(got.values).length) setProblem('Nothing for these fields was found in the files.')
    } catch (e) {
      setProblem(errorMessage(e, 'The files could not be read.'))
    } finally {
      setReading(false)
    }
  }
  return (
    <div className="space-y-2" data-tour="chat-card">
      <AssistantMessage ts={ts} text={`I can ${reply.tool === 'run' ? 'run' : 'schedule'} ${found.name} for you.${reply.tool === 'schedule' ? (reply.when ? ` It would run ${reply.when}.` : ' I will ask you when.') : ''}`} />
      {!ran && !here && cutShort(itemId) && <p role="status" className="ml-9 text-xs text-[#8e8e8e]">{cutShort(itemId)}</p>}
      {!ran && stale && !here && (
        <div className="ml-9 flex flex-wrap items-center gap-3 text-xs text-[#8e8e8e]">
          <span>This request is old. Start a new run so you know what it will do.</span>
          {reply.tool === 'schedule'
            ? <Button variant="outline" size="sm" disabled={openGuide.isPending} onClick={() => openGuide.mutate({ kind: 'schedule', ...guide })}>Start again</Button>
            : <Button variant="outline" size="sm" disabled={runInChat.isPending} onClick={() => runInChat.mutate(found, { onSuccess: loadChat })}>Start a new run</Button>}
        </div>
      )}
      {!ran && (!stale || here) && <div className="ml-9 space-y-3 rounded-[10px] border border-white/[0.08] p-4">
        {files && (
          <div className="space-y-2 text-xs text-[#8e8e8e]">
            <p className="break-all">
              {files.paths.length > 3 ? `${files.paths.length} files attached.` : files.paths.map((p) => p.split(/[\\/]/).pop()).join(', ')}
            </p>
            {files.note && <p>{files.note}</p>}
            {files.list && reply.tool === 'run' && reply.check?.length ? (
              <p role="status" className="text-amber-400">
                Check {reply.check.map((n) => found.inputs.find((i) => i.name === n)?.label || n.replace(/_/g, ' ')).join(', ')} before you open the list. Your message went on after it{reply.left_out ? `, and this may have been left out: “${reply.left_out}”` : ''}.
              </p>
            ) : null}
            {files.list && (
              <Button variant="outline" size="sm" disabled={openGuide.isPending} onClick={() => openGuide.mutate({ kind: 'list', ...guide, answers: emptyList(files.list, files.note) })}>
                {files.rows ? `Open this list (${files.rows} ${files.rows === 1 ? 'row' : 'rows'})` : 'Open this list'}
              </Button>
            )}
            {files.read && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" disabled={reading} onClick={read}>
                  {reading ? 'Reading…' : 'Read these files'}
                </Button>
                <span>They would be sent to {files.goes_to}. Check the values before you run.</span>
              </div>
            )}
            {problem && <p role="alert" className="text-amber-400">{problem}</p>}
          </div>
        )}
        {here ? (
          <ChatRun
            onDone={() => {
              const failed = active.status === 'finished' && active.result && !active.result.ok && !active.result.ask
              // A run that did not finish leaves a line in the chat in place of its card: the line has the values, Run again and Report.
              let note: Promise<unknown> = Promise.resolve()
              if (failed && chatId) {
                const line = failedNote(found, active.inputs, active.result?.reason ?? '')
                // The line lands at the bottom: under a newer request it says it is about the earlier one (T-BUG-14).
                note = runChatNote(chatId, `${newest ? '' : 'Earlier run: '}${line.text}`, itemId, undefined, line.failed, active.lines)
                  .then(() => useThreadStore.getState().load(`chat:${chatId}`))
              }
              void note.catch(() => undefined).then(() => finishRun())
            }}
            onRunAgain={() => {
              const inputs = active.inputs
              // Something that cannot be undone shows its values again first instead of starting at once (UX-17).
              if (reply.tool === 'run' && reply.ask_first) {
                setValues(inputs)
                void finishRun()
                return
              }
              // The stopped run stays in the chat as a line, not replaced without trace (T-UX-40).
              if (chatId && active?.result && !active.result.ok && !active.result.ask)
                void runChatNote(chatId, `${found.name} didn’t finish.${active.result.reason ? ` ${active.result.reason}` : ''} Running it again.`, '', undefined, undefined, active.lines)
                  .then(() => useThreadStore.getState().load(`chat:${chatId}`)).catch(() => undefined)
              setStarting(true)   // no blank gap between the old card closing and the new run showing (UX-01)
              void finishRun().then(() => run(inputs)).finally(() => setStarting(false))
            }}
          />
        ) : files?.list ? null : reply.tool === 'schedule' ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="brand" size="sm" disabled={openGuide.isPending} onClick={scheduleIt}>Schedule it</Button>
            <Button variant="outline" size="sm" disabled={runInChat.isPending}
              onClick={() => runInChat.mutate({ ...found, inputs_used: values, chat_id: chatId }, { onSuccess: loadChat })}>
              Run now instead
            </Button>
          </div>
        ) : (<>
        {/* With a list attached the list button is the only way on: no one-row form beside it (UX-55). */}
        <fieldset disabled={touring} className="contents"><WorkflowForm workflow={found} values={values} onChange={setValues} /></fieldset>
        {reply.tool === 'run' && reply.check?.length ? (
          <p role="status" className="text-xs text-amber-400">
            Check {reply.check.map((n) => found.inputs.find((i) => i.name === n)?.label || n.replace(/_/g, ' ')).join(', ')} before you run. Your message went on after it{reply.left_out ? `, and this may have been left out: “${reply.left_out}”` : ''}.
          </p>
        ) : null}
        {reply.tool === 'run' && reply.ask_first && (
          <p className="text-xs text-[#8e8e8e]">
            This one can do something that cannot be undone{loadAutoApprove() ? ', so press Run now yourself' : ''}. It will ask you once more just before that step.
          </p>
        )}
        {blocked && active && <p role="status" className="text-xs text-[#8e8e8e]">{active.workflow.name} is still running. Press Stop on its card, or wait for it to finish.</p>}
        {starting && <p role="status" className="text-xs text-[#8e8e8e]">Starting…</p>}
        {/* Its place stays when the last box is filled in: the button must not move up under the pointer (UX-34). */}
        <div className="min-h-4">
          {missing && !blocked && !starting && (
            <p role={pressedEmpty ? 'alert' : 'status'} className={`text-xs ${pressedEmpty ? 'text-amber-400' : 'text-[#8e8e8e]'}`}>
              Fill in {empty.map((i) => i.label || i.name.replace(/_/g, ' ')).join(', ')} to run it.
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            variant="brand"
            size="sm"
            data-tour="chat-run"
            disabled={blocked || starting}
            onClick={() => (missing ? setPressedEmpty(true) : run(values))}
          >
            {starting ? 'Starting…' : 'Run now'}
          </Button>
          {!touring && <Button
            variant="outline"
            size="sm"
            disabled={openGuide.isPending}
            onClick={scheduleIt}
          >
            Schedule it
          </Button>}
        </div>
        </>)}
      </div>}
    </div>
  )
}

const GLYPH = { running: 'run', done: 'ok', failed: 'fail', needs_you: 'warn' } as const

const ITEM_GLYPH = { waiting: 'none', running: 'run', done: 'ok', failed: 'fail', skipped: 'none' } as const

/** "Run A, then B, then C": the line as one card, with a form for whatever each run still needs. Nothing starts until the person presses. */
function LineCard({ reply, itemId, ts, workflows, chatId, ran, stale }: {
  reply: Extract<ChatReply, { tool: 'run_many' }>
  itemId: string
  ts?: string
  workflows: MyWorkflow[]
  chatId?: string
  ran: boolean
  stale: boolean
}) {
  const queue = useRunQueue((s) => s.queues[itemId])
  const [values, setValues] = useState<Record<string, string>[]>(() => reply.runs.map((r) => r.inputs))
  const [pressedEmpty, setPressedEmpty] = useState(false)
  const steps = reply.runs.map((r, i) => ({ pick: r, flow: workflows.find((w) => w.skill === r.skill && w.workspace_id === r.workspace_id), values: values[i] ?? {} }))
  const lost = steps.find((x) => !x.flow)
  const empty = (x: (typeof steps)[number]) => (x.flow?.inputs ?? []).filter((f) => !f.optional && !x.values[f.name]?.trim())
  const anyEmpty = steps.some((x) => empty(x).length > 0)
  if (ran) return null
  if (queue) return <QueueProgress queue={queue} itemId={itemId} ts={ts} />
  const intro = `I can run these ${reply.runs.length} one after another, in the order you asked.`
  if (lost || stale) {
    return <AssistantMessage ts={ts} text={lost ? `${lost.pick.name} is no longer shared with you, so I did not start the line.` : 'This request is old. Ask again so you know what it will do.'} />
  }
  return (
    <div className="space-y-2">
      <AssistantMessage ts={ts} text={intro} />
      {cutShort(itemId) && <p role="status" className="ml-9 text-xs text-[#8e8e8e]">{cutShort(itemId)}</p>}
      <div className="ml-9 space-y-3 rounded-[10px] border border-white/[0.08] p-4">
        <ol className="space-y-3">
          {steps.map((x, i) => (
            <li key={i} className="space-y-2">
              <p className="text-[var(--text-primary)]">{i + 1}. {x.pick.name}</p>
              {x.flow && x.flow.inputs.length > 0 && (
                <WorkflowForm workflow={x.flow} values={x.values} onChange={(v) => setValues((all) => all.map((one, j) => (j === i ? v : one)))} />
              )}
              {x.pick.check?.length ? <p role="status" className="text-xs text-amber-400">Check {x.pick.check.map((n) => x.flow?.inputs.find((i) => i.name === n)?.label || n.replace(/_/g, ' ')).join(', ')}: your message went on after it{x.pick.left_out ? `, and this may have been left out: “${x.pick.left_out}”` : ''}.</p> : null}
              {x.pick.ask_first && <p className="text-xs text-[#8e8e8e]">This one can do something that cannot be undone, so it waits for your own press when its turn comes.</p>}
            </li>
          ))}
        </ol>
        {reply.attached?.length ? <p className="text-xs text-[#8e8e8e]">The attached file was not used. Files go with one workflow at a time.</p> : null}
        <p className="text-xs text-[#8e8e8e]">Each one starts after the one before it has finished well. If one does not finish, I stop and ask you. “Auto approve” does not start a line.</p>
        {pressedEmpty && anyEmpty && <p role="alert" className="text-xs text-amber-400">Fill in the empty boxes to run them.</p>}
        <Button
          variant="brand"
          size="sm"
          onClick={() => {
            if (anyEmpty) return setPressedEmpty(true)
            if (chatId) useRunQueue.getState().begin(itemId, chatId, steps.map((x) => ({ workflow: x.flow as MyWorkflow, inputs: x.values, askFirst: Boolean(x.pick.ask_first) })))
          }}
        >
          Run in this order
        </Button>
      </div>
    </div>
  )
}

/** A line of runs under way: each step's place, the one running now, and the question after one that did not finish. */
function QueueProgress({ queue, itemId, ts }: { queue: Queue; itemId: string; ts?: string }) {
  const active = useRunStore((s) => s.active)
  const { press, carryOn, retry, stopHere } = useRunQueue.getState()
  const here = active?.chat?.itemId === itemId
  const next = queue.items.findIndex((i) => i.state === 'waiting')
  const failed = queue.items.findIndex((i) => i.state === 'failed')
  const single = queue.items.length === 1
  return (
    <div className="space-y-2">
      <AssistantMessage ts={ts} text={single ? `${failed >= 0 ? 'Did not finish' : 'Waiting for its turn'}: ${queue.items[0].workflow.name}.` : 'Running them in the order you asked.'} />
      <div className="ml-9 space-y-3 rounded-[10px] border border-white/[0.08] p-4">
        {!single && (
          <ol className="space-y-1.5">
            {queue.items.map((it, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className="mt-[3px]"><StatusGlyph kind={ITEM_GLYPH[it.state]} /></span>
                <span className={it.state === 'failed' ? 'text-status-error' : 'text-[var(--text-primary)]'}>
                  {i + 1}. {it.workflow.name}{it.state === 'skipped' ? ' (not run)' : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
        {queue.waitingFor && next >= 0 && queue.items.every((i) => i.state !== 'running') && (
          <p role="status" className="text-xs text-[#8e8e8e]">{single ? 'It' : queue.items[next].workflow.name} starts by itself when {queue.waitingFor} has finished. Computers run one workflow at a time.
            {/* What holds it up, when that is a sign-in in another chat (BUG-29). */}
            {active?.lines.filter((l) => l.state === 'needs_you').slice(-1).map((l) => <span key={l.key} className="block">{queue.waitingFor}: {l.text}</span>)}
          </p>
        )}
        {next >= 0 && queue.items[next].askFirst && !queue.items[next].pressed && !queue.asking && (
          <div className="space-y-2">
            <p className="text-xs text-[#8e8e8e]">{queue.items[next].workflow.name} can do something that cannot be undone, so it waits for your press. It will ask you once more just before that step.</p>
            <Button variant="brand" size="sm" onClick={() => press(itemId, next)}>Run {queue.items[next].workflow.name}</Button>
          </div>
        )}
        {here && (
          <ChatRun
            onDone={() => void stopHere(itemId)}
            onRunAgain={() => void retry(itemId)}
          />
        )}
        {/* A line of one whose failed run another chat's run has since taken the place of. */}
        {queue.asking && failed >= 0 && single && !here && (
          <div className="space-y-2">
            <p role="status" className="text-[var(--text-primary)]">{queue.items[failed].reason ?? 'It did not finish.'}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="brand" size="sm" onClick={() => void stopHere(itemId)}>Close</Button>
              <Button variant="outline" size="sm" onClick={() => void retry(itemId)}>Run again</Button>
            </div>
          </div>
        )}
        {queue.asking && failed >= 0 && !single && (
          <div className="space-y-2">
            <p role="status" className="text-[var(--text-primary)]">
              {queue.items[failed].workflow.name} did not finish.
              {next >= 0 ? ` I did not start ${queue.items[next].workflow.name}. Carry on with it?` : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              {next >= 0 && <Button variant="brand" size="sm" onClick={() => void carryOn(itemId)}>Carry on with the next one</Button>}
              <Button variant="outline" size="sm" onClick={() => void stopHere(itemId)}>Stop here</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** A run started from chat, laid out like a test in the builder: every step as it happens, a question as a card to pick from. */
function ChatRun({ onDone, onRunAgain }: { onDone: () => void; onRunAgain: () => void }) {
  const run = useRunStore((s) => s.active)
  const answer = useRunStore((s) => s.answer)
  const stop = useRunStore((s) => s.stop)
  const abandon = useRunStore((s) => s.abandon)
  const [fills, setFills] = useState<Record<string, string>>({})
  const [often, setOften] = useState<Often>('sometimes')
  if (!run) return null
  const given = givenInputs(run.workflow.inputs, run.inputs)
  const finished = run.status === 'finished'
  const result = run.result
  const ask = result?.ask
  const files = result ? runBlock(result.message, 'Downloaded files') : []
  const warnings = result ? runBlock(result.message, 'Warning') : []
  const steps = (
    <ol className="space-y-1">
      {run.lines.map((l) => (
        <li key={l.key} className="flex items-start gap-2.5">
          <span className="mt-[3px]"><StatusGlyph kind={GLYPH[l.state] ?? 'none'} /></span>
          <span className={l.state === 'failed' ? 'text-status-error' : 'text-[var(--text-primary)]'}>{l.text}</span>
        </li>
      ))}
      {!run.lines.length && !finished && <li className="text-[var(--text-meta)]">Getting started…</li>}
    </ol>
  )
  if (ask) {
    return (
      <>
      <CardShell glyph="run" title="Run paused">
        {given.length > 0 && <p className="mb-2 break-words text-xs text-[var(--text-secondary)]">This run uses — {given.join(' · ')}</p>}
        {steps}
      </CardShell>
      <Docked>
      <CardShell
        tour="chat-question"
        glyph="warn"
        title={ask.title || 'The page needs your decision'}
        lead={ask.message || undefined}
        meta="Paused"
        footer={<Button variant="ghost" size="sm" onClick={abandon}>Stop this run</Button>}
      >
        {ask.fields?.length ? <div className="mb-3"><PopupFields fields={ask.fields} values={fills} onChange={setFills} /></div> : null}
        {ask.signature && <div className="mb-3"><OftenPicker value={often} onChange={setOften} /></div>}
        <ul className="space-y-1.5" role="radiogroup" aria-label={ask.title || 'Choose'}>
          {ask.choices.map((c) => (
            <li key={c.id}>
              {/* A button, not a never-checked radio: a click while the card redraws was dropped (BUG-18). */}
              <button type="button" role="radio" aria-checked={false}
                className="flex w-full cursor-pointer items-start gap-2.5 rounded-[8px] border border-[var(--border-default)] px-3 py-2 text-left hover:bg-white/[0.04]"
                onClick={() => {
                  void answer({ step_index: ask.step_index, choice: c.id, fills: ask.fields?.length ? fills : undefined, often: ask.signature ? often : undefined })
                  setOften('sometimes')
                  setFills({})
                }}>
                <span aria-hidden className="mt-1 size-3 shrink-0 rounded-full border border-white/60" />
                <span className="min-w-0">
                  <span className="block text-[var(--text-primary)]">{c.label}</span>
                  {c.role === 'consequential' && <span className="block text-xs text-[var(--text-meta)]">{/\b(send|submit|post)\b/i.test(c.label) ? 'Sends this' : 'Changes or removes data'}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {ask.signature && <p className="mt-2 text-xs text-[var(--text-meta)]">{REMEMBER_NOTE}</p>}
      </CardShell>
      </Docked>
      </>
    )
  }
  return (
    <CardShell
      tour={finished && !result?.ok ? 'chat-failed' : undefined}
      glyph={!finished ? 'run' : result?.ok ? 'ok' : 'fail'}
      title={!finished ? `Running ${run.workflow.name}` : result?.ok ? 'Finished' : 'Didn’t finish'}
      footer={!finished
        ? <Button variant="outline" size="sm" disabled={run.stopState === 'stopping'} onClick={() => void stop()}>
            {run.stopState === 'stopping' ? 'Stopping…' : 'Stop this run'}
          </Button>
        : <>
            <Button variant="brand" size="sm" onClick={onDone}>{result?.ok ? 'Done' : 'Close'}</Button>
            <Button variant="outline" size="sm" onClick={onRunAgain}>Run again</Button>
            <ReportProblemButton run={reportOf(run)} />
          </>}
    >
      {steps}
      {run.stopState === 'failed' && !finished && <p role="status" className="mt-2 text-xs text-status-warn">Stop did not reach the run yet. Press Stop again in a moment.</p>}
      {finished && result && !result.ok && (result.reason || result.message) && <p role="status" className="mt-2 text-[var(--text-primary)]">{result.reason || result.message}</p>}
      {finished && result?.ok && given.length > 0 && <p className="mt-2 break-words text-xs text-[var(--text-secondary)]">Used — {given.join(' · ')}</p>}
      {/* Where the run ended, so "finished" can be checked after the browser closes (T-UX-50). */}
      {finished && result?.picture && <img src={result.picture} alt="The page as the run left it" className="mt-2 max-h-40 rounded-md border border-white/10" />}
      {result && <RunOutputs message={result.message} />}
      {files.map((f) => <div key={f} className="mt-2"><SavedFile path={f} /></div>)}
      {warnings.map((w) => <p key={w} className="mt-1 text-xs text-status-warn">▲ {w}</p>)}
      {finished && run.popupSent && <p role="status" className="mt-2 text-xs text-[var(--text-secondary)]">{SENT_NOTE}</p>}
      {(run.details.length > 0 || (finished && result?.message)) && (
        <Disclosure label="Details">{[result?.message, ...run.details.map((d) => `${d.phase}  ${d.ms} ms`)].filter(Boolean).join('\n')}</Disclosure>
      )}
    </CardShell>
  )
}
