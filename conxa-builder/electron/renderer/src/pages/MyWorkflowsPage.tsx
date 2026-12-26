import { useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { myWorkflowHistory, myWorkflows, openRunChat, type MyRun } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { ReportProblemButton } from '@/components/myWorkflows/ReportProblemButton'
import { RunOutcome } from '@/components/myWorkflows/RunOutcome'

const KEY = ['my-workflows']
const HISTORY_KEY = ['my-workflow-history']

export const workflowPath = (w: { workspace_id: string; skill: string }) =>
  `/my-workflows/${encodeURIComponent(w.workspace_id)}/${encodeURIComponent(w.skill)}`

/** Run: a new chat with this workflow's input card. */
export function useRunInChat() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: openRunChat,
    onSuccess: ({ chat_id, item_id }) => {
      void qc.invalidateQueries({ queryKey: ['chats'] })
      navigate(`/chat/${chat_id}`, { state: { opened: item_id } })   // Run pressed: auto approve may start it at once (UX-01)
    },
    onError: (e) => toast.error(errorMessage(e, 'The chat could not be opened.')),
  })
}

/** What the admin shared with this person. Run opens a chat; the name opens list runs and schedules. */
export function MyWorkflowsPage() {
  // Opening the page checks for new workflows, which can take minutes; the list on this computer shows meanwhile (PG-06).
  const listQ = useQuery({ queryKey: KEY, queryFn: () => myWorkflows(true), staleTime: 5 * 60_000, retry: false })
  const hereQ = useQuery({ queryKey: ['my-workflows-here'], queryFn: () => myWorkflows(false), enabled: !listQ.data, gcTime: 0, retry: false })
  const [q, setQ] = useState('')
  const runInChat = useRunInChat()
  const busy = listQ.isFetching
  const workflows = (listQ.data ?? hereQ.data)?.workflows ?? []
  const problem = listQ.error
  const needle = q.trim().toLowerCase()
  // By name, so a workflow is found in the same place every visit (T-UX-04). Recent ones are under "Recent runs".
  const shown = (needle ? workflows.filter((w) => `${w.name} ${w.description}`.toLowerCase().includes(needle)) : [...workflows])
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

  return (
    <div className="mx-auto h-full w-full max-w-2xl space-y-4 overflow-y-auto p-6">
      <PageHeader title="My workflows" />
      {(problem || listQ.data?.problem) && (
        <p role="alert" className="text-sm text-amber-400">
          {problem ? errorMessage(problem, 'Your workflows could not be checked.') : listQ.data?.problem}
        </p>
      )}
      {busy && workflows.length > 0 && <p role="status" className="text-xs text-[#8e8e8e]">Checking for new workflows…</p>}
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
            <li key={`${w.workspace_id}:${w.skill}`} className="flex items-center gap-2 pr-3">
              <NavLink
                to={workflowPath(w)}
                className="block min-w-0 flex-1 px-4 py-3 outline-none hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-brand/55"
              >
                <span className="block truncate text-sm text-[#e8e6e3]">{w.name}</span>
                {w.description && <span className="block truncate text-xs text-[#8e8e8e]">{w.description}</span>}
              </NavLink>
              <Button variant="outline" size="sm" aria-label={`Run ${w.name}`} disabled={runInChat.isPending} onClick={() => runInChat.mutate(w)}>
                Run
              </Button>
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
            <RunOutcome run={r} label={[r.name, new Date(r.at * 1000).toLocaleString(), duration(r)].filter(Boolean).join(' · ')} />
            {!r.waiting && <ReportProblemButton run={r} />}
          </li>
        ))}
      </ul>
    </section>
  )
}

const duration = (r: MyRun) => {
  if (!Number.isFinite(r.duration_ms)) return ''   // an older scheduled run kept no time (UX-67)
  const s = Math.round(r.duration_ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
