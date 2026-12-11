import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { loadAutoApprove, myWorkflowHistory, myWorkflows, readChatFiles, runChatNote, type ChatReply } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { workflowPath as path } from '@/pages/MyWorkflowsPage'
import { finishRun } from '@/pages/MyWorkflowRunPage'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import { CardShell } from '@/components/conversation/parts'
import { runBlock } from '@/api/myWorkflowsApi'
import { RunOutputs } from '@/components/myWorkflows/RunOutputs'
import { SavedFile } from '@/components/myWorkflows/SavedFile'
import { PopupFields, REMEMBER_NOTE, SENT_NOTE } from '@/components/myWorkflows/RunQuestion'
import { selectThread, useThreadStore } from '@/store/threadStore'
import { startChatRun } from '@/lib/chatRun'
import { givenInputs } from '@/lib/runLog'
import { useRunStore } from '@/store/runStore'
import { WorkflowForm } from '@/components/myWorkflows/WorkflowForm'
import { AssistantMessage } from '@/components/conversation/parts'
import { Button } from '@/components/ui/button'
import { useState } from 'react'

/** What Conxa says back in a Chat-tab chat. It proposes: the person's button runs or schedules ("auto approve" presses it in ChatPage). */
export function RunReply({ reply, ts, itemId }: { reply: ChatReply; ts?: string; itemId: string }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { chatId } = useParams()
  const active = useRunStore((s) => s.active)
  // Once its run has worked, the summary below is the whole story: the card goes.
  const ran = useThreadStore((s) => selectThread(`chat:${chatId}`)(s).items.some((i) => i.for === itemId))
  // Only the newest request in a chat can start a run, and only for a while: an old filled-in form (a real issue,
  // a real payment) must not wait there for a stray click (UX-11).
  const newest = useThreadStore((s) => {
    const asks = selectThread(`chat:${chatId}`)(s).items.filter((i) => {
      const r = i.reply as ChatReply | undefined
      return r && (r.tool === 'run' || r.tool === 'schedule')
    })
    return asks[asks.length - 1]?.id === itemId
  })
  const age = ts ? Date.now() - Date.parse(ts) : 0
  const stale = !newest || age > 12 * 3600_000
  const flows = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), staleTime: 5 * 60_000, retry: false })
  const history = useQuery({ queryKey: ['my-workflow-history'], queryFn: myWorkflowHistory, enabled: reply.tool === 'status' })
  const workflows = flows.data?.workflows ?? []
  const [values, setValues] = useState<Record<string, string>>(
    reply.tool === 'run' || reply.tool === 'schedule' ? reply.inputs : {},
  )

  const [starting, setStarting] = useState(false)
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState('')
  const [pressedEmpty, setPressedEmpty] = useState(false)

  if (reply.tool === 'list') {
    return <AssistantMessage ts={ts} text={workflows.length ? `Your workflows:\n${workflows.map((w) => w.name).join('\n')}` : 'Nothing has been shared with you yet.'} />
  }
  if (reply.tool === 'status') {
    const runs = history.data?.runs.slice(0, 5) ?? []
    return (
      <AssistantMessage
        ts={ts}
        text={runs.length
          ? runs.map((r) => `${r.name}: ${r.ok ? 'finished' : 'did not finish'}, ${new Date(r.at * 1000).toLocaleString()}`).join('\n')
          : 'Nothing has been run on this computer yet.'}
      />
    )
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
  const run = (inputs: Record<string, string>) => {
    if (chatId) startChatRun(qc, chatId, itemId, found, inputs)
  }
  const here = active?.chat?.itemId === itemId
  // Only a run still going (or waiting for an answer) blocks another; a finished one is replaced (BUG-02).
  const blocked = Boolean(active && (active.status === 'running' || active.result?.ask))
  const empty = found.inputs.filter((i) => !i.optional && !values[i.name]?.trim())
  const missing = empty.length > 0
  const query = new URLSearchParams({ workspace: found.workspace_id, skill: found.skill })
  const files = reply.files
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
    <div className="space-y-2">
      <AssistantMessage ts={ts} text={`I can ${reply.tool === 'run' ? 'run' : 'schedule'} ${found.name} for you.${reply.tool === 'schedule' ? ` It would run ${reply.when}.` : ''}`} />
      {!ran && stale && !here && (
        <div className="ml-9 flex items-center gap-3 text-xs text-[#8e8e8e]">
          <span>This request is old. Start a new run so you know what it will do.</span>
          <Button variant="outline" size="sm" onClick={() => navigate(path(found))}>Open {found.name}</Button>
        </div>
      )}
      {!ran && (!stale || here) && <div className="ml-9 space-y-3 rounded-[10px] border border-white/[0.08] p-4">
        {files && (
          <div className="space-y-2 text-xs text-[#8e8e8e]">
            <p className="break-all">
              {files.paths.length > 3 ? `${files.paths.length} files attached.` : files.paths.map((p) => p.split(/[\\/]/).pop()).join(', ')}
            </p>
            {files.list && (
              <Button variant="outline" size="sm" onClick={() => navigate(path(found), { state: { listPath: files.list } })}>
                {files.rows ? `Run for all ${files.rows} rows` : 'Run for every row'}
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
              // A run that did not finish leaves a line in the chat, so closing its card does not erase the failure (UX-16).
              const note = failed && chatId
                ? runChatNote(chatId, `${found.name} didn’t finish.${active.result?.reason ? ` ${active.result.reason}` : ''}`, '')
                  .then(() => useThreadStore.getState().load(`chat:${chatId}`))
                : Promise.resolve()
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
              setStarting(true)   // no blank gap between the old card closing and the new run showing (UX-01)
              void finishRun().then(() => run(inputs)).finally(() => setStarting(false))
            }}
          />
        ) : (<>
        <WorkflowForm workflow={found} values={values} onChange={setValues} />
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
            disabled={blocked || starting}
            onClick={() => (missing ? setPressedEmpty(true) : run(values))}
          >
            {starting ? 'Starting…' : 'Run now'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/schedule/new?${query}`, { state: { values } })}
          >
            Schedule it
          </Button>
        </div>
        </>)}
      </div>}
    </div>
  )
}

const GLYPH = { running: 'run', done: 'ok', failed: 'fail', needs_you: 'warn' } as const

/** A run started from chat, laid out like a test in the builder: every step as it happens, a question as a card to pick from. */
function ChatRun({ onDone, onRunAgain }: { onDone: () => void; onRunAgain: () => void }) {
  const run = useRunStore((s) => s.active)
  const answer = useRunStore((s) => s.answer)
  const stop = useRunStore((s) => s.stop)
  const abandon = useRunStore((s) => s.abandon)
  const [fills, setFills] = useState<Record<string, string>>({})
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
      <CardShell
        glyph="warn"
        title={ask.title || 'The page needs your decision'}
        lead={ask.message || undefined}
        meta="Paused"
        footer={<Button variant="ghost" size="sm" onClick={abandon}>Stop this run</Button>}
      >
        {ask.fields?.length ? <div className="mb-3"><PopupFields fields={ask.fields} values={fills} onChange={setFills} /></div> : null}
        <ul className="space-y-1.5" role="radiogroup" aria-label={ask.title || 'Choose'}>
          {ask.choices.map((c) => (
            <li key={c.id}>
              {/* A button, not a never-checked radio: a click while the card redraws was dropped (BUG-18). */}
              <button type="button" role="radio" aria-checked={false}
                className="flex w-full cursor-pointer items-start gap-2.5 rounded-[8px] border border-[var(--border-default)] px-3 py-2 text-left hover:bg-white/[0.04]"
                onClick={() => {
                  void answer({ step_index: ask.step_index, choice: c.id, fills: ask.fields?.length ? fills : undefined })
                  setFills({})
                }}>
                <span aria-hidden className="mt-1 size-3 shrink-0 rounded-full border border-white/60" />
                <span className="min-w-0">
                  <span className="block text-[var(--text-primary)]">{c.label}</span>
                  {c.role === 'consequential' && <span className="block text-xs text-[var(--text-meta)]">Changes or removes data</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {ask.signature && <p className="mt-2 text-xs text-[var(--text-meta)]">{REMEMBER_NOTE}</p>}
        {given.length > 0 && <p className="mb-2 break-words text-xs text-[var(--text-secondary)]">This run uses — {given.join(' · ')}</p>}
        <div className="mt-3">{steps}</div>
      </CardShell>
    )
  }
  return (
    <CardShell
      glyph={!finished ? 'run' : result?.ok ? 'ok' : 'fail'}
      title={!finished ? `Running ${run.workflow.name}` : result?.ok ? 'Finished' : 'Didn’t finish'}
      footer={!finished
        ? <Button variant="outline" size="sm" disabled={run.stopState === 'stopping'} onClick={() => void stop()}>
            {run.stopState === 'stopping' ? 'Stopping…' : 'Stop this run'}
          </Button>
        : <>
            <Button variant="brand" size="sm" onClick={onDone}>Done</Button>
            <Button variant="outline" size="sm" onClick={onRunAgain}>Run again</Button>
          </>}
    >
      {steps}
      {run.stopState === 'failed' && !finished && <p role="status" className="mt-2 text-xs text-status-warn">Stop did not reach the run yet. Press Stop again in a moment.</p>}
      {finished && result && !result.ok && (result.reason || result.message) && <p role="status" className="mt-2 text-[var(--text-primary)]">{result.reason || result.message}</p>}
      {finished && result?.ok && given.length > 0 && <p className="mt-2 break-words text-xs text-[var(--text-secondary)]">Used — {given.join(' · ')}</p>}
      {result && <RunOutputs message={result.message} />}
      {files.map((f) => <div key={f} className="mt-2"><SavedFile path={f} /></div>)}
      {warnings.map((w) => <p key={w} className="mt-1 text-xs text-status-warn">▲ {w}</p>)}
      {finished && run.popupSent && <p role="status" className="mt-2 text-xs text-[var(--text-secondary)]">{SENT_NOTE}</p>}
    </CardShell>
  )
}
