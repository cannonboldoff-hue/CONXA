import { cmd, CmdError } from '@/lib/ipc'
import { errorMessages } from '@/lib/errorMessages'
import type {
  WorkflowResponse,
  WorkflowRevalidationResponse,
  WorkflowStepMutationResponse,
  WorkflowUndoRedoResponse,
} from '../types/workflow'

export const errorMessage = (err: unknown, fallback: string) => {
  // Prefer friendly copy keyed on the backend error code, then the raw backend
  // message, then the caller's fallback.
  if (err instanceof CmdError && errorMessages[err.code]) {
    return errorMessages[err.code]
  }
  if (err instanceof Error) {
    const msg = err.message.trim()
    if (msg) return msg
  }
  if (typeof err === 'string' && err.trim()) return err.trim()
  return fallback
}

export type SkillSummary = {
  skill_id: string
  title: string
  version: number
  step_count: number
  modified_at: number
}

// ─────────────────────────────────────────────────
// Skills
// ─────────────────────────────────────────────────

export function fetchSkillList(): Promise<{ skills: SkillSummary[] }> {
  return cmd<{ skills: SkillSummary[] }>('list_skills')
}

export function fetchWorkflow(skillId: string): Promise<WorkflowResponse> {
  // 'get_skill_workflow' — distinct from 'get_workflow', which now fetches the
  // top-level Workflow entity (see api/workflowsApi.ts). This one still fetches
  // a compiled skill's step-editor payload by skill_id, unchanged otherwise.
  return cmd<WorkflowResponse>('get_skill_workflow', { skill_id: skillId })
}

export function patchStep(
  skillId: string,
  stepIndex: number,
  patch: Record<string, unknown>,
  assistLlm = false,
  /** Addresses a nested branch-body step (e.g. "branch.steps[1]") instead of the top-level step
   * at stepIndex — see cmd_patch_step's `path` parameter (handlers/workflow_editor.py). Omit for
   * ordinary top-level step patches. */
  path?: string,
): Promise<WorkflowRevalidationResponse> {
  return cmd('patch_step', { skill_id: skillId, step_index: stepIndex, patch, assist_llm: assistLlm, path })
}

export function patchSkillInputs(
  skillId: string,
  body: { inputs: Record<string, unknown>[]; title?: string | null },
): Promise<Record<string, unknown>> {
  return cmd<Record<string, unknown>>('update_workflow_inputs', { skill_id: skillId, ...body })
}

export function postWorkflowReplaceLiterals(
  skillId: string,
  body: { find: string; replace_with: string },
): Promise<{
  skill_id: string
  meta: Record<string, unknown>
  workflow: WorkflowResponse
  match_count: number
}> {
  return cmd('replace_literals', { skill_id: skillId, ...body })
}

export function postReorder(skillId: string, newOrder: number[]): Promise<WorkflowStepMutationResponse> {
  return cmd('reorder_steps', { skill_id: skillId, new_order: newOrder })
}

export function postInsertStep(
  skillId: string,
  body: { action_kind: string; insert_after?: number | null },
): Promise<WorkflowStepMutationResponse> {
  return cmd('insert_step', { skill_id: skillId, ...body })
}

export function deleteStep(skillId: string, stepIndex: number): Promise<WorkflowStepMutationResponse> {
  return cmd('delete_step', { skill_id: skillId, step_index: stepIndex })
}

/** An action the build left out, named in plain words, that Human Edit can put back (EZ-16). */
export type LeftOutStep = { step_key: string; title: string }

export function leftOutSteps(skillId: string): Promise<{ steps: LeftOutStep[] }> {
  return cmd('left_out_steps', { skill_id: skillId })
}

export function restoreLeftOutStep(skillId: string, stepKey: string): Promise<WorkflowStepMutationResponse> {
  return cmd('restore_left_out_step', { skill_id: skillId, step_key: stepKey })
}

/** Forget one popup answer kept in the workflow: that popup is asked about again. */
export function removePopupAnswer(skillId: string, index: number): Promise<unknown> {
  return cmd('remove_popup_answer', { skill_id: skillId, index })
}

/** Structural mutations scoped to an if_present step's nested body
 * (`steps[stepIndex]["branch"]["steps"]`) — mirror postInsertStep/deleteStep/postReorder but
 * addressed by the parent step's index. See BranchBodyEditor.tsx. */
export function postInsertBranchStep(
  skillId: string,
  stepIndex: number,
  body: { action_kind: string; insert_after?: number | null },
): Promise<WorkflowStepMutationResponse> {
  return cmd('insert_branch_step', { skill_id: skillId, step_index: stepIndex, ...body })
}

export function deleteBranchStep(
  skillId: string,
  stepIndex: number,
  nestedIndex: number,
): Promise<WorkflowStepMutationResponse> {
  return cmd('delete_branch_step', { skill_id: skillId, step_index: stepIndex, nested_index: nestedIndex })
}

export function postReorderBranchSteps(
  skillId: string,
  stepIndex: number,
  newOrder: number[],
): Promise<WorkflowStepMutationResponse> {
  return cmd('reorder_branch_steps', { skill_id: skillId, step_index: stepIndex, new_order: newOrder })
}

/** Human resolves a recorder-flagged optional interstitial (recording-next-steps.md Priority 2).
 * `keepAsStep=false` (default) converts the step into a real try_dismiss branch; `true` is the
 * reviewer's "No, it's not optional" answer — clears the hint, leaves the step untouched. See
 * StepEditorDTO.optional_hint and cmd_confirm_optional_interstitial. */
export function confirmOptionalInterstitial(
  skillId: string,
  stepIndex: number,
  keepAsStep = false,
): Promise<WorkflowStepMutationResponse> {
  return cmd('confirm_optional_interstitial', { skill_id: skillId, step_index: stepIndex, keep_as_step: keepAsStep })
}

export function undoWorkflow(skillId: string): Promise<WorkflowUndoRedoResponse> {
  return cmd('undo_workflow', { skill_id: skillId })
}

export function redoWorkflow(skillId: string): Promise<WorkflowUndoRedoResponse> {
  return cmd('redo_workflow', { skill_id: skillId })
}

export type SignOffResult = {
  skill_id: string
  signed_off: boolean
  built: boolean
  waiting_on: string[]
  build_error?: string
}

export function postSignOff(skillId: string): Promise<SignOffResult> {
  return cmd<SignOffResult>('sign_off_workflow', { skill_id: skillId })
}

export function fetchMetrics(): Promise<Record<string, unknown>> {
  return cmd<Record<string, unknown>>('get_metrics')
}
