import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { accessMe } from '@/api/accessApi'
import { fetchWorkflows } from '@/api/workflowsApi'
import { DeleteWorkflowButton } from '@/components/DeleteWorkflowButton'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { chatArchive, chatList } from '@/api/conversationApi'
import { workflowArchive, workflowMarks } from '@/api/workflowsApi'
import { allowedModes } from '@/lib/shellMode'

const when = (t: string | undefined) => (t ? new Date(t).toLocaleDateString() : '')

/** Chats and workflows the person archived. Unarchive puts them back in the sidebar. */
export function ArchivedTab() {
  const qc = useQueryClient()
  const chatsQ = useQuery({ queryKey: ['chats-archived'], queryFn: () => chatList(true), retry: false })
  const marksQ = useQuery({ queryKey: ['workflow-marks'], queryFn: workflowMarks, retry: false })
  const wfQ = useQuery({ queryKey: ['workflows'], queryFn: fetchWorkflows })
  const canBuild = allowedModes(useQuery({ queryKey: ['access-me'], queryFn: accessMe, retry: false, staleTime: 60_000 }).data).includes('builder')
  const onError = (e: unknown) => toast.error((e as Error).message)

  const unchat = useMutation({
    mutationFn: (id: string) => chatArchive(id, false),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['chats-archived'] }); void qc.invalidateQueries({ queryKey: ['chats'] }) },
    onError,
  })
  const unflow = useMutation({
    mutationFn: (id: string) => workflowArchive(id, false),
    onSuccess: (data) => qc.setQueryData(['workflow-marks'], data),
    onError,
  })

  const chats = chatsQ.data?.chats ?? []
  const archived = new Set(marksQ.data?.archived ?? [])
  const workflows = (wfQ.data?.workflows ?? []).filter((w) => archived.has(w.id))
  const Empty = () => <p className="text-sm text-[var(--text-meta)]">Nothing archived.</p>

  return (
    <Tabs defaultValue="chats">
      <TabsList>
        <TabsTrigger value="chats">Chats</TabsTrigger>
        <TabsTrigger value="workflows">Workflows</TabsTrigger>
      </TabsList>
      <TabsContent value="chats" className="mt-3">
        {chats.length === 0 ? <Empty /> : (
          <ul className="divide-y divide-white/8">
            {chats.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[var(--text-primary)]">{c.title}</span>
                  <span className="block text-xs text-[var(--text-meta)]">Archived {when(c.updated_at)}</span>
                </span>
                <Button size="sm" variant="outline" disabled={unchat.isPending} onClick={() => unchat.mutate(c.id)}>Unarchive</Button>
              </li>
            ))}
          </ul>
        )}
      </TabsContent>
      <TabsContent value="workflows" className="mt-3">
        {workflows.length === 0 ? <Empty /> : (
          <ul className="divide-y divide-white/8">
            {workflows.map((w) => (
              <li key={w.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">{w.name}</span>
                <Button size="sm" variant="outline" disabled={unflow.isPending} onClick={() => unflow.mutate(w.id)}>Unarchive</Button>
                {canBuild && (
                  <DeleteWorkflowButton
                    workflow={w}
                    label="Delete for good"
                    onDeleted={() => { void qc.invalidateQueries({ queryKey: ['workflows'] }); void qc.invalidateQueries({ queryKey: ['groups'] }) }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </TabsContent>
    </Tabs>
  )
}
