import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, Play, RefreshCw, XCircle } from 'lucide-react'
import {
  deleteMySchedule, myWorkflowHistory, mySchedules, myWorkflows, runBlock, runChat, runChatInfo, runMyWorkflow, scheduleMyWorkflow,
  type ChatReply, type MyRun, type MyWorkflow, type RunAnswer, type RunAsk,
} from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { ListRunner } from '@/components/myWorkflows/ListRunner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const KEY = ['my-workflows']
const HISTORY_KEY = ['my-workflow-history']
const SCHEDULES_KEY = ['my-schedules']

/** What the admin shared with this person. Running one happens on this computer. */
export function MyWorkflowsPage({ onSignOut }: { onSignOut?: () => void }) {
  const qc = useQueryClient()
  // Opening the page checks for new workflows; the list on this computer shows if that fails.
  const listQ = useQuery({ queryKey: KEY, queryFn: () => myWorkflows(true), staleTime: 5 * 60_000, retry: false })
  const refresh = useMutation({ mutationFn: () => myWorkflows(true), onSuccess: (data) => qc.setQueryData(KEY, data) })
  const busy = listQ.isFetching || refresh.isPending
  const workflows = listQ.data?.workflows ?? []
  const problem = listQ.error ?? refresh.error

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 overflow-y-auto p-6">
      <PageHeader
        title="My workflows"
        inlineActions
        actions={
          <>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => refresh.mutate()}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              Refresh
            </Button>
            {onSignOut && (
              <Button size="sm" variant="ghost" onClick={onSignOut}>
                Sign out
              </Button>
            )}
          </>
        }
      />
      {(problem || listQ.data?.problem) && (
        <p role="alert" className="text-sm text-amber-400">
          {problem ? errorMessage(problem, 'Your workflows could not be checked.') : listQ.data?.problem}
        </p>
      )}
      {workflows.length > 0 && <RunChat workflows={workflows} />}
      {!workflows.length && (
        <p className="text-sm text-[#8e8e8e]">
          {busy ? 'Getting your workflows…' : 'Nothing has been shared with you yet. Your admin decides what appears here.'}
        </p>
      )}
      <ul className="space-y-3">
        {workflows.map((w) => (
          <WorkflowCard key={`${w.workspace_id}:${w.skill}`} workflow={w} />
        ))}
      </ul>
      <Scheduled />
      <RecentRuns />
    </div>
  )
}

/** Chat can list, report, and fill in a form. The person's button is what runs or schedules anything. */
function RunChat({ workflows }: { workflows: MyWorkflow[] }) {
  const [message, setMessage] = useState('')
  const info = useQuery({
    queryKey: ['run-chat-info'], queryFn: runChatInfo, retry: false,
    refetchInterval: (q) => (q.state.data?.local.startsWith('Getting') ? 5000 : false),
  })
  const ask = useMutation({ mutationFn: runChat, onSuccess: () => setMessage('') })
  const goesTo = ask.data?.goes_to ?? info.data?.goes_to

  return (
    <section className="space-y-2" aria-label="Chat">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (message.trim()) ask.mutate(message)
        }}
      >
        <Input
          aria-label="Ask Conxa"
          placeholder="For example: run the invoice workflow for INV-1042"
          maxLength={1000}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={!message.trim() || ask.isPending}>
          {ask.isPending && <Loader2 className="size-3.5 animate-spin" />}
          Send
        </Button>
      </form>
      <p className="text-xs text-[#8e8e8e]">
        {goesTo === 'this computer' ? 'Your message is answered on this computer' : goesTo ? `Your message goes to ${goesTo}` : 'Your message goes to the AI your company chose'}, with your workflow
        and field names and whether recent runs finished. What a run reads or returns never does.
      </p>
      {info.data?.local && <p className="text-xs text-[#8e8e8e]">{info.data.local}</p>}
      {ask.error && (
        <p role="alert" className="text-sm text-amber-400">{errorMessage(ask.error, 'Chat could not answer.')}</p>
      )}
      {ask.data && <ChatAnswer key={ask.submittedAt} reply={ask.data.reply} workflows={workflows} />}
    </section>
  )
}

function ChatAnswer({ reply, workflows }: { reply: ChatReply; workflows: MyWorkflow[] }) {
  const history = useQuery({ queryKey: HISTORY_KEY, queryFn: myWorkflowHistory })
  const say = (text: string) => <p role="status" className="whitespace-pre-line text-sm text-[#e8e6e3]">{text}</p>
  if (reply.tool === 'list') return say(`Your workflows:\n${workflows.map((w) => w.name).join('\n')}`)
  if (reply.tool === 'status') {
    const runs = history.data?.runs.slice(0, 5) ?? []
    return say(
      runs.length
        ? runs.map((r) => `${r.name}: ${r.ok ? 'finished' : 'did not finish'}, ${new Date(r.at * 1000).toLocaleString()}`).join('\n')
        : 'Nothing has been run on this computer yet.',
    )
  }
  const found = reply.tool !== 'help' && workflows.find((w) => w.skill === reply.skill && w.workspace_id === reply.workspace_id)
  if (reply.tool === 'help' || !found) {
    return say('I can list your workflows, run one, tell you how recent runs went, or schedule one.')
  }
  return (
    <div className="space-y-1">
      {say(
        reply.tool === 'run'
          ? 'Check the details, then press Run.'
          : `Check the details, then schedule it to run ${reply.when}. It runs while this computer is on and Conxa has been opened since it started.`,
      )}
      <ul>
        <WorkflowCard workflow={found} initial={reply.inputs} schedule={reply.tool === 'schedule' ? reply : undefined} />
      </ul>
    </div>
  )
}

function Scheduled() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: SCHEDULES_KEY, queryFn: mySchedules, retry: false })
  const remove = useMutation({
    mutationFn: deleteMySchedule,
    onSuccess: () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY }),
  })
  const problem = q.error ?? remove.error
  if (problem) return <p role="alert" className="text-sm text-amber-400">{errorMessage(problem, 'Schedules could not be read.')}</p>
  const rows = q.data?.schedules ?? []
  if (!rows.length) return null
  return (
    <section className="space-y-2" aria-label="Scheduled">
      <h2 className="text-sm font-medium text-[#e8e6e3]">Scheduled</h2>
      <ul className="divide-y divide-white/[0.06]">
        {rows.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="text-[#a3a3a3]">
              {s.name}, {s.when}
              {s.last && s.last !== 'completed' && <span className="text-amber-400"> (last time it did not finish)</span>}
            </span>
            <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(s.id)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Kept on this computer only. */
function RecentRuns() {
  const q = useQuery({ queryKey: HISTORY_KEY, queryFn: myWorkflowHistory })
  const runs = q.data?.runs ?? []
  if (!runs.length) return null
  return (
    <section className="space-y-2" aria-label="Recent runs">
      <h2 className="text-sm font-medium text-[#e8e6e3]">Recent runs</h2>
      <ul className="divide-y divide-white/[0.06]">
        {runs.map((r) => (
          <li key={`${r.at}:${r.skill}`} className="py-2">
            <RunOutcome run={r} label={`${r.name} · ${new Date(r.at * 1000).toLocaleString()} · ${duration(r)}`} />
          </li>
        ))}
      </ul>
    </section>
  )
}

const duration = (r: MyRun) => {
  const s = Math.round(r.duration_ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Plain words first; the engine's full reply is behind the summary line. */
function RunOutcome({ run, label }: { run: { ok: boolean; message: string }; label?: string }) {
  const files = runBlock(run.message, 'Downloaded files')
  const warnings = runBlock(run.message, 'Warning')
  return (
    <div role="status" className="flex gap-2 text-sm">
      {run.ok ? (
        <CheckCircle2 aria-label="Done" className="size-4 shrink-0 text-emerald-400" />
      ) : (
        <XCircle aria-label="Did not finish" className="size-4 shrink-0 text-red-400" />
      )}
      <div className="min-w-0 space-y-1">
        <details>
          <summary className="cursor-pointer text-[#e8e6e3]">{label ?? (run.ok ? 'Done.' : 'This run did not finish.')}</summary>
          <pre className="whitespace-pre-wrap break-words text-xs text-[#8e8e8e]">{run.message}</pre>
        </details>
        {files.map((f) => (
          <p key={f} className="break-all text-xs text-[#a3a3a3]">Saved file: {f}</p>
        ))}
        {warnings.map((w) => (
          <p key={w} className="text-xs text-amber-400">{w}</p>
        ))}
      </div>
    </div>
  )
}

/** A popup nobody may answer for the person. The page stays open while they decide. */
function RunQuestion({ ask, disabled, onChoose }: { ask: RunAsk; disabled: boolean; onChoose: (id: string) => void }) {
  return (
    <div role="alert" className="space-y-2 rounded-[8px] border border-amber-500/30 bg-amber-500/10 p-3">
      <p className="text-sm font-medium text-[#e8e6e3]">{ask.title || 'The website is asking something'}</p>
      {ask.message && <p className="whitespace-pre-wrap text-sm text-[#a3a3a3]">{ask.message}</p>}
      <div className="flex flex-wrap gap-2">
        {ask.choices.map((c) => (
          <Button
            key={c.id}
            type="button"
            size="sm"
            variant={c.role === 'consequential' ? 'destructive' : 'outline'}
            disabled={disabled}
            onClick={() => onChoose(c.id)}
          >
            {c.label}
            {c.role === 'consequential' && ' (changes or removes data)'}
          </Button>
        ))}
      </div>
    </div>
  )
}

function WorkflowCard({ workflow, initial, schedule }: {
  workflow: MyWorkflow
  initial?: Record<string, string>
  schedule?: { cron: string; when: string }
}) {
  const [values, setValues] = useState<Record<string, string>>(initial ?? {})
  const qc = useQueryClient()
  const run = useMutation({
    mutationFn: (answer?: RunAnswer) => runMyWorkflow(workflow, values, answer),
    onSettled: () => qc.invalidateQueries({ queryKey: HISTORY_KEY }),
  })
  const plan = useMutation({
    mutationFn: () => scheduleMyWorkflow(workflow, values, schedule!.cron),
    onSuccess: () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY }),
  })
  const missing = workflow.inputs.some((i) => !i.optional && !values[i.name]?.trim())

  return (
    <li className="rounded-[10px] border border-white/[0.08] p-4">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (schedule) plan.mutate()
          else run.mutate(undefined)
        }}
      >
        <div>
          <h2 className="text-sm font-medium text-[#e8e6e3]">{workflow.name}</h2>
          {workflow.description && <p className="text-sm text-[#8e8e8e]">{workflow.description}</p>}
        </div>
        {workflow.inputs.map((i) => (
          <label key={i.name} className="block space-y-1 text-sm text-[#a3a3a3]">
            <span>
              {i.label || i.name.replace(/_/g, ' ')}
              {i.optional && ' (optional)'}
            </span>
            <Input
              type={i.sensitive ? 'password' : 'text'}
              value={values[i.name] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [i.name]: e.target.value }))}
            />
          </label>
        ))}
        <Button type="submit" size="sm" disabled={missing || run.isPending || plan.isPending || plan.isSuccess}>
          {run.isPending || plan.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
          {schedule ? 'Schedule it' : run.isPending ? 'Running…' : 'Run'}
        </Button>
        {plan.data && (
          <p role="status" className="text-sm text-emerald-400">
            {plan.data.problem ?? `Scheduled: runs ${plan.data.when}.`}
          </p>
        )}
        {plan.error && (
          <p role="alert" className="text-sm text-red-400">{errorMessage(plan.error, 'The schedule could not be saved.')}</p>
        )}
        {run.data?.ask ? (
          <RunQuestion
            ask={run.data.ask}
            disabled={run.isPending}
            onChoose={(choice) => run.mutate({ step_index: run.data!.ask!.step_index, choice })}
          />
        ) : (
          run.data && <RunOutcome run={run.data} />
        )}
        {run.error && (
          <p role="alert" className="text-sm text-red-400">
            {errorMessage(run.error, 'This run could not start.')}
          </p>
        )}
      </form>
      {!initial && workflow.inputs.length > 0 && <ListRunner workflow={workflow} />}
    </li>
  )
}
