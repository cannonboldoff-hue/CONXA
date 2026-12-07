import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, NavLink } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { myWorkflows } from '@/api/myWorkflowsApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { ListRunner } from '@/components/myWorkflows/ListRunner'
import { RunLog } from '@/components/myWorkflows/RunLog'
import { WorkflowForm, missingInputs } from '@/components/myWorkflows/WorkflowForm'
import { Button } from '@/components/ui/button'
import { useBrowserStore } from '@/store/browserStore'
import { useRunStore, workflowKey } from '@/store/runStore'

/** Done: the run's browser goes only now, and only because the person pressed it. */
export async function finishRun() {
  const browserRun = useBrowserStore.getState().run
  if (browserRun) await window.conxa.panel.closeRun({ runId: browserRun.runId }).catch(() => undefined)
  useRunStore.getState().clear()
}

/** One workflow: its fields, then Run. While it runs, the same place shows what it is doing. */
export function MyWorkflowRunPage() {
  const { workspaceId = '', skill = '' } = useParams<{ workspaceId: string; skill: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const listQ = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), staleTime: 5 * 60_000, retry: false })
  const workflow = listQ.data?.workflows.find((w) => w.workspace_id === workspaceId && w.skill === skill)
  const key = workflowKey({ workspace_id: workspaceId, skill })
  const location = useLocation()
  const carried = location.state as { values?: Record<string, string>; start?: boolean; listPath?: string; listAuto?: boolean } | null
  const active = useRunStore((s) => s.active)
  const draft = useRunStore((s) => s.drafts[key])
  const setDraft = useRunStore((s) => s.setDraft)
  const start = useRunStore((s) => s.start)
  const [values, setValuesState] = useState<Record<string, string>>(carried?.values ?? draft ?? {})
  const setValues = (v: Record<string, string>) => {
    setValuesState(v)
    setDraft(key, v)
  }
  const [list, setList] = useState(Boolean(carried?.listPath))

  const run = (inputs: Record<string, string>) => {
    if (!workflow) return
    void start(workflow, inputs).finally(() => qc.invalidateQueries({ queryKey: ['my-workflow-history'] }))
  }

  // "Run" pressed on a chat suggestion: the person already pressed it, so it starts once the form is ready.
  const autoStart = useRef(Boolean(carried?.start))
  useEffect(() => {
    if (autoStart.current && workflow && !active && !missingInputs(workflow, values)) {
      autoStart.current = false
      run(values)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflow, active])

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
  const other = active && !here ? active : null
  const missing = missingInputs(workflow, values)

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 overflow-y-auto p-6">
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
          <form
            className="max-w-2xl space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (!missing && !other) run(values)
            }}
          >
            <WorkflowForm workflow={workflow} values={values} onChange={setValues} />
            <Button
              type="submit"
              variant="brand"
              size="lg"
              disabled={missing || Boolean(other)}
              title={missing ? "Fill in every field that isn't marked optional" : undefined}
            >
              Run
            </Button>
            {other && (
              <p className="text-sm text-[#a3a3a3]">
                Finish with {other.workflow.name} first: press Done in its log.{' '}
                <NavLink to={`/my-workflows/${encodeURIComponent(other.workflow.workspace_id)}/${encodeURIComponent(other.workflow.skill)}`} className="text-[#e8e6e3] underline">
                  Go to it
                </NavLink>
              </p>
            )}
            <div className="flex gap-2">
              {workflow.inputs.length > 0 && (
                <Button type="button" variant="ghost" size="sm" aria-expanded={list} onClick={() => setList((v) => !v)}>
                  Run from a list
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => navigate(`/schedule/new?workspace=${encodeURIComponent(workspaceId)}&skill=${encodeURIComponent(skill)}`, { state: { values } })}
              >
                Schedule
              </Button>
            </div>
          </form>
          {list && !other && <ListRunner workflow={workflow} initialPath={carried?.listPath} auto={carried?.listAuto} />}
        </>
      )}
    </div>
  )
}

