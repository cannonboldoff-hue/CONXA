import { useState } from 'react'
import { useLocation, useNavigate, useParams, NavLink } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { myWorkflows } from '@/api/myWorkflowsApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { ListRunner } from '@/components/myWorkflows/ListRunner'
import { RunLog } from '@/components/myWorkflows/RunLog'
import { useRunInChat } from '@/pages/MyWorkflowsPage'
import { Button } from '@/components/ui/button'
import { useBrowserStore } from '@/store/browserStore'
import { useRunStore, workflowKey } from '@/store/runStore'

/** Done: the run's browser goes only now, and only because the person pressed it. */
export async function finishRun() {
  const mine = useRunStore.getState().active?.logId
  const browserRun = useBrowserStore.getState().run
  if (browserRun) await window.conxa.panel.closeRun({ runId: browserRun.runId }).catch(() => undefined)
  // Closing takes a moment: a run that started meanwhile is not this one's to put away (BUG-39).
  if (useRunStore.getState().active?.logId === mine) useRunStore.getState().clear()
}

/** One workflow: Run (in a chat), Run from a list and Schedule. */
export function MyWorkflowRunPage() {
  const { workspaceId = '', skill = '' } = useParams<{ workspaceId: string; skill: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const listQ = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), staleTime: 5 * 60_000, retry: false })
  const workflow = listQ.data?.workflows.find((w) => w.workspace_id === workspaceId && w.skill === skill)
  const key = workflowKey({ workspace_id: workspaceId, skill })
  const carried = useLocation().state as { listPath?: string; listAuto?: boolean; chatId?: string } | null
  const active = useRunStore((s) => s.active)
  const start = useRunStore((s) => s.start)
  const runInChat = useRunInChat()
  const [list, setList] = useState(Boolean(carried?.listPath))

  const run = (inputs: Record<string, string>) => {
    if (!workflow) return
    void start(workflow, inputs).finally(() => qc.invalidateQueries({ queryKey: ['my-workflow-history'] }))
  }

  if (!workflow) {
    return (
      <div className="mx-auto w-full max-w-2xl space-y-3 p-6">
        <PageHeader title="My workflows" onBack={() => navigate('/my-workflows')} />
        {!listQ.isPending && (
          <>
            <p className="text-sm text-[#a3a3a3]">This workflow isn't shared with you any more.</p>
            <NavLink to="/my-workflows" className="text-sm text-[#e8e6e3] underline">Back to My workflows</NavLink>
          </>
        )}
      </div>
    )
  }

  const here = active && workflowKey(active.workflow) === key
  // Only a run that is still going holds the list back: a finished one waiting for "Done" is not a lock (BUG-02).
  const other = active && !here && (active.status === 'running' || active.result?.ask) ? active : null

  return (
    <div className="mx-auto h-full w-full max-w-2xl space-y-4 overflow-y-auto p-6">
      <PageHeader title={workflow.name} onBack={() => navigate('/my-workflows')} />
      {workflow.description && <p className="text-sm text-[#a3a3a3]">{workflow.description}</p>}
      {here ? (
        <RunLog
          onDone={() => void finishRun()}
          onRunAgain={() => {
            const inputs = active.inputs
            void finishRun().then(() => run(inputs))
          }}
        />
      ) : (
        <>
          <div className="flex gap-2">
            <Button variant="brand" disabled={runInChat.isPending} onClick={() => runInChat.mutate(workflow)}>
              Run
            </Button>
            {workflow.inputs.length > 0 && (
              <Button variant="ghost" aria-expanded={list} onClick={() => setList((v) => !v)}>
                Run from a list
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => navigate(`/schedule/new?workspace=${encodeURIComponent(workspaceId)}&skill=${encodeURIComponent(skill)}`)}
            >
              Schedule
            </Button>
          </div>
          {list && other && <p role="status" className="text-sm text-[#a3a3a3]">{other.workflow.name} is running. The list can start when it has finished.</p>}
          {list && !other && <ListRunner workflow={workflow} initialPath={carried?.listPath} auto={carried?.listAuto} chatId={carried?.chatId} />}
        </>
      )}
    </div>
  )
}

