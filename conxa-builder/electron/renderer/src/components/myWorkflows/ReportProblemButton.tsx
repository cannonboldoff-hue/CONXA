import { useNavigate } from 'react-router-dom'
import type { ReportedRun } from '@/api/myWorkflowsApi'
import { Button } from '@/components/ui/button'
import type { ActiveRun } from '@/store/runStore'

/** The run on screen, with its step lines and typed values (the values only so the log can hide them). */
export const reportOf = (run: ActiveRun): ReportedRun => ({
  workspace_id: run.workflow.workspace_id,
  skill: run.workflow.skill,
  name: run.workflow.name,
  ok: Boolean(run.result?.ok),
  message: run.result?.message ?? '',
  reason: run.result?.reason,
  at: Date.now() / 1000,
  steps: run.lines.map((l) => `${l.state === 'failed' ? 'FAILED: ' : ''}${l.text}`),
  inputs: run.inputs,
})

/** On every ended run (good ones too: a wrong result can look like a success) and the workflow chats. Opens the report; sends nothing. */
export function ReportProblemButton({ run, workflowId }: { run?: ReportedRun; workflowId?: string }) {
  const navigate = useNavigate()
  return (
    <Button variant="ghost" size="sm" onClick={() => navigate('/report-bug', { state: { run, workflowId } })}>
      Report this problem
    </Button>
  )
}
