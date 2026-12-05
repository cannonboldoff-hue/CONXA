import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, Play, RefreshCw, XCircle } from 'lucide-react'
import {
  myWorkflowHistory, myWorkflows, runBlock, runMyWorkflow,
  type MyRun, type MyWorkflow, type RunAnswer, type RunAsk,
} from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const KEY = ['my-workflows']
const HISTORY_KEY = ['my-workflow-history']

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
      <RecentRuns />
    </div>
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

function WorkflowCard({ workflow }: { workflow: MyWorkflow }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const qc = useQueryClient()
  const run = useMutation({
    mutationFn: (answer?: RunAnswer) => runMyWorkflow(workflow, values, answer),
    onSettled: () => qc.invalidateQueries({ queryKey: HISTORY_KEY }),
  })
  const missing = workflow.inputs.some((i) => !i.optional && !values[i.name]?.trim())

  return (
    <li className="rounded-[10px] border border-white/[0.08] p-4">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          run.mutate(undefined)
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
        <Button type="submit" size="sm" disabled={missing || run.isPending}>
          {run.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
          {run.isPending ? 'Running…' : 'Run'}
        </Button>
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
    </li>
  )
}
