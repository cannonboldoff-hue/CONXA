import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, RefreshCw } from 'lucide-react'
import { myWorkflowHistory, myWorkflows, type MyRun } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RunOutcome } from '@/components/myWorkflows/RunOutcome'

const KEY = ['my-workflows']
const HISTORY_KEY = ['my-workflow-history']

export const workflowPath = (w: { workspace_id: string; skill: string }) =>
  `/my-workflows/${encodeURIComponent(w.workspace_id)}/${encodeURIComponent(w.skill)}`

/** What the admin shared with this person: a list to pick from. Running one is on its own page. */
export function MyWorkflowsPage() {
  const qc = useQueryClient()
  // Opening the page checks for new workflows; the list on this computer shows if that fails.
  const listQ = useQuery({ queryKey: KEY, queryFn: () => myWorkflows(true), staleTime: 5 * 60_000, retry: false })
  const refresh = useMutation({ mutationFn: () => myWorkflows(true), onSuccess: (data) => qc.setQueryData(KEY, data) })
  const [q, setQ] = useState('')
  const busy = listQ.isFetching || refresh.isPending
  const workflows = listQ.data?.workflows ?? []
  const problem = listQ.error ?? refresh.error
  const needle = q.trim().toLowerCase()
  const shown = needle
    ? workflows.filter((w) => `${w.name} ${w.description}`.toLowerCase().includes(needle))
    : workflows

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
      {workflows.length > 0 && (
        <Input aria-label="Search your workflows" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      )}
      {busy && !workflows.length ? (
        <div className="space-y-2" aria-hidden>
          {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-[8px] bg-white/[0.05]" />)}
        </div>
      ) : !workflows.length ? (
        <p className="text-sm text-[#8e8e8e]">Nothing has been shared with you yet. Your admin decides what appears here.</p>
      ) : !shown.length ? (
        <p className="text-sm text-[#8e8e8e]">No workflow matches “{q.trim()}”.</p>
      ) : (
        <ul className="divide-y divide-white/[0.06] rounded-[10px] border border-white/[0.08]">
          {shown.map((w) => (
            <li key={`${w.workspace_id}:${w.skill}`}>
              <NavLink
                to={workflowPath(w)}
                className="block px-4 py-3 outline-none hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-brand/55"
              >
                <span className="block truncate text-sm text-[#e8e6e3]">{w.name}</span>
                {w.description && <span className="block truncate text-xs text-[#8e8e8e]">{w.description}</span>}
              </NavLink>
            </li>
          ))}
        </ul>
      )}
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
