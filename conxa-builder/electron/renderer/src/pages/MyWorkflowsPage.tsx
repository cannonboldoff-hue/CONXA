import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, Play, RefreshCw, XCircle } from 'lucide-react'
import { myWorkflows, runMyWorkflow, type MyWorkflow } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const KEY = ['my-workflows']

/** What the admin shared with this person. Running one happens on this computer. */
export function MyWorkflowsPage() {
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
          <Button size="sm" variant="outline" disabled={busy} onClick={() => refresh.mutate()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Refresh
          </Button>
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
    </div>
  )
}

function WorkflowCard({ workflow }: { workflow: MyWorkflow }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const run = useMutation({ mutationFn: () => runMyWorkflow(workflow, values) })
  const missing = workflow.inputs.some((i) => !i.optional && !values[i.name]?.trim())

  return (
    <li className="rounded-[10px] border border-white/[0.08] p-4">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          run.mutate()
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
        {run.data && (
          <div role="status" className="flex gap-2 text-sm">
            {run.data.ok ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="size-4 shrink-0 text-red-400" />
            )}
            <details className="min-w-0">
              <summary className="cursor-pointer text-[#e8e6e3]">
                {run.data.ok ? 'Done.' : 'This run did not finish.'}
              </summary>
              <pre className="whitespace-pre-wrap break-words text-xs text-[#8e8e8e]">{run.data.message}</pre>
            </details>
          </div>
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
