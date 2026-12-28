import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { downloadWorkflows, myWorkflows, openGuide, openRunChat } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { useThreadStore } from '@/store/threadStore'

const KEY = ['my-workflows']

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

/** Schedule or Run from list: a guided conversation in the workflow's chat. */
export function useOpenGuide() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const location = useLocation()
  return useMutation({
    mutationFn: openGuide,
    onSuccess: ({ chat_id }) => {
      void qc.invalidateQueries({ queryKey: ['chats'] })
      void useThreadStore.getState().load(`chat:${chat_id}`)   // the chat may already be on screen
      if (location.pathname !== `/chat/${chat_id}`) navigate(`/chat/${chat_id}`)
    },
    onError: (e) => toast.error(errorMessage(e, 'The chat could not be opened.')),
  })
}

/** What the admin shared with this person. Each row: Schedule, Run from list and Run, each opening the workflow's chat. */
export function MyWorkflowsPage() {
  // Opening the page checks for new workflows, which can take minutes; the list on this computer shows meanwhile (PG-06).
  const qc = useQueryClient()
  const listQ = useQuery({ queryKey: KEY, queryFn: () => downloadWorkflows(qc), staleTime: 5 * 60_000, retry: false })
  const hereQ = useQuery({ queryKey: ['my-workflows-here'], queryFn: () => myWorkflows(false), enabled: !listQ.data, gcTime: 0, retry: false })
  const [q, setQ] = useState('')
  const runInChat = useRunInChat()
  const guide = useOpenGuide()
  const opening = runInChat.isPending || guide.isPending
  const busy = listQ.isFetching
  const workflows = (listQ.data ?? hereQ.data)?.workflows ?? []
  const problem = listQ.error
  const needle = q.trim().toLowerCase()
  // By name, so a workflow is found in the same place every visit (T-UX-04); practice ones last.
  const shown = (needle ? workflows.filter((w) => `${w.name} ${w.description}`.toLowerCase().includes(needle)) : [...workflows])
    .sort((a, b) => Number(a.workspace_id === 'practice') - Number(b.workspace_id === 'practice') || a.name.localeCompare(b.name, undefined, { numeric: true }))

  return (
    <div className="mx-auto h-full w-full max-w-6xl space-y-4 overflow-y-auto p-6 scrollbar-none">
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
        <div className="space-y-2">
          <p role="status" className="text-sm text-[#8e8e8e]">Getting your workflows… The first time can take a minute.</p>
          {[0, 1, 2].map((i) => <div key={i} aria-hidden className="h-12 animate-pulse rounded-[8px] bg-white/[0.05]" />)}
        </div>
      ) : !workflows.length ? (
        <p className="text-sm text-[#8e8e8e]">Nothing has been shared with you yet. Your admin decides what appears here.</p>
      ) : !shown.length ? (
        <p className="text-sm text-[#8e8e8e]">No workflow matches “{q.trim()}”.</p>
      ) : (
        <ul className="divide-y divide-white/[0.06] rounded-[10px] border border-white/[0.08]">
          {shown.map((w) => (
            <li key={`${w.workspace_id}:${w.skill}`} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <div className="min-w-[14rem] flex-1">
                <span className="block truncate text-sm text-[#e8e6e3]">{w.name}{w.workspace_id === 'practice' && <span className="ml-2 text-xs text-[#8e8e8e]">Practice</span>}</span>
                {w.description && <span className="line-clamp-2 text-xs text-[#8e8e8e]" title={w.description}>{w.description}</span>}
              </div>
              <Button variant="ghost" size="sm" aria-label={`Schedule ${w.name}`} disabled={opening}
                onClick={() => guide.mutate({ kind: 'schedule', workspace_id: w.workspace_id, skill: w.skill })}>
                Schedule
              </Button>
              {w.inputs.length > 0 && (
                <Button variant="ghost" size="sm" aria-label={`Run ${w.name} from a list`} disabled={opening}
                  onClick={() => guide.mutate({ kind: 'list', workspace_id: w.workspace_id, skill: w.skill })}>
                  Run from list
                </Button>
              )}
              <Button variant="outline" size="sm" aria-label={`Run ${w.name}`} disabled={opening} onClick={() => runInChat.mutate(w)}>
                Run
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
