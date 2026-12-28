import { cmd, CmdError } from '@/lib/ipc'
import { errorMessages } from '@/lib/errorMessages'
import type {
  ForEachSuggestion,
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

export type SkillPackageWorkflowSummary = {
  workflow_slug: string
  display_label?: string
  modified_at: number
  files: string[]
}

export type SkillPackageSummary = {
  package_name: string
  package_folder?: string
  package_path?: string
  modified_at: number
  workflows: SkillPackageWorkflowSummary[]
  files: string[]
}

export type SkillPackageFiles = {
  package_name: string
  bundle_name?: string
  files: Record<string, string>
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

// ─────────────────────────────────────────────────
// Skill packages
// ─────────────────────────────────────────────────

export function fetchSkillPackageList(): Promise<{ packages: SkillPackageSummary[]; bundle_root: string }> {
  return cmd('list_skill_packages')
}

export function fetchSkillPackageFiles(bundleName: string): Promise<SkillPackageFiles> {
  return cmd<SkillPackageFiles>('list_skill_package_files', { package_name: bundleName })
}

// ── Human Review Copilot (BUILD-26) ──────────────────────────────────────────────────────────
// A chat turn diagnoses from the server-assembled evidence bundle (conxa_compile/editor/
// evidence.py — the copilot backend resolves the workflow's most recent test run on its own, no
// run_id needed from here) and may return pre-gated proposals; the renderer never applies one
// itself — accept delegates server-side to the exact patch_step path a manual edit takes, reject
// only logs. See conxa_compile/editor/copilot_proposals.py for what "pre-gated" means.

export type CopilotTurnMessage = { role: 'user' | 'assistant'; text: string }

export type CopilotProposal = {
  id: string
  command: string
  why: string
  evidence_refs?: string[]
  preview: { before: unknown; after: unknown }
  // `patch_step` proposals only:
  patch?: Record<string, unknown>
  step_key?: string | null
  field?: string
  // `insert_overlay_branch` proposals only (BUILD-26 stage f) — an inserted step, not an edited
  // field, so it carries no step_key/field of its own.
  primitive?: 'try_dismiss' | 'if_present'
  overlay_id?: string
  after_step_key?: string | null
  nested_step?: Record<string, unknown> | null
  // `structural_op` proposals only (BUILD-26 stage g) — insert/delete/move a step, or a
  // workflow-level edit. `op` names which; the renderer never inspects the rest itself, it just
  // round-trips whatever the gate produced back to `accept_copilot_proposal` unchanged (see
  // acceptCopilotProposal below) — the server is the only side that interprets these fields.
  op?: 'insert_step' | 'delete_step' | 'move_step' | 'update_inputs' | 'replace_literals'
  action_kind?: string
  fields?: Record<string, unknown>
  identity_from_step_key?: string | null
  inputs?: unknown[]
  find?: string
  replace?: string
}

/** Resolves the proposal's step_key to the CURRENT step_index server-side, then patches through
 *  cmd_patch_step — same undo entry, same edits.jsonl trail (attributed source="copilot") a
 *  manual edit gets. Refuses with `proposal_stale` if the workflow changed since this was shown.
 *
 *  An `insert_overlay_branch` proposal (BUILD-26 stage f) carries no step_key — the same command
 *  name routes server-side to a different accept path (cmd_insert_step + cmd_patch_step, +
 *  cmd_insert_branch_step for if_present) based on `command`/`primitive` in the payload.
 *
 *  A `structural_op` proposal (BUILD-26 stage g) round-trips as one op in a single-item `ops`
 *  batch — the server applies it (and any sibling ops accepted alongside it in the same call)
 *  as one all-or-nothing change with exactly one undo entry. This function always sends a
 *  one-element batch; a caller that wants to accept several structural proposals together should
 *  call `acceptCopilotProposalBatch` instead. */
export function acceptCopilotProposal(
  skillId: string,
  proposal: CopilotProposal,
): Promise<WorkflowRevalidationResponse> {
  if (proposal.command === 'structural_op') {
    return acceptCopilotProposalBatch(skillId, [proposal])
  }
  return cmd('accept_copilot_proposal', {
    skill_id: skillId,
    step_key: proposal.step_key ?? null,
    patch: proposal.patch,
    proposal_id: proposal.id,
    command: proposal.command,
    primitive: proposal.primitive,
    overlay_id: proposal.overlay_id,
    after_step_key: proposal.after_step_key ?? null,
    nested_step: proposal.nested_step ?? null,
  })
}

/** Accepts several `structural_op` proposals as ONE batch — one document write, one undo entry,
 *  aborting the whole batch untouched if any op in it turns out stale. Use this when the reviewer
 *  accepts a multi-step proposal (e.g. "insert an agent step, then hover the result")
 *  as a single action rather than one accept per step. */
export function acceptCopilotProposalBatch(
  skillId: string,
  proposals: CopilotProposal[],
): Promise<WorkflowRevalidationResponse> {
  return cmd('accept_copilot_proposal', {
    skill_id: skillId,
    command: 'structural_op',
    proposal_id: proposals.map((p) => p.id).join(','),
    ops: proposals.map((p) => ({
      op: p.op,
      step_key: p.step_key ?? null,
      after_step_key: p.after_step_key ?? null,
      action_kind: p.action_kind,
      fields: p.fields ?? {},
      identity_from_step_key: p.identity_from_step_key ?? null,
      inputs: p.inputs,
      find: p.find,
      replace: p.replace,
    })),
  })
}

/** Changes nothing in the compiled skill — logs the rejection so the correction dataset never
 *  keeps only the flattering half. An insert_overlay_branch rejection sends overlay_id instead of
 *  step_key — the backend logs it against "overlay:<overlay_id>" since there is no step to name. */
export function rejectCopilotProposal(skillId: string, proposal: CopilotProposal): Promise<{ ok: boolean }> {
  return cmd('reject_copilot_proposal', {
    skill_id: skillId,
    step_key: proposal.step_key ?? null,
    overlay_id: proposal.overlay_id,
    proposal_id: proposal.id,
    field: proposal.field,
    why: proposal.why,
    command: proposal.command,
  })
}

/** BUILD-26 stage g: the archive above was write-only until now — this resumes the last saved
 *  conversation for a skill instead of always starting cold, called from copilotStore's
 *  `ensureFor` the first time a skill's panel opens in this session. Empty when there is no
 *  archive yet. */
export function loadLastCopilotSession(skillId: string): Promise<{ messages: CopilotTurnMessage[] }> {
  return cmd('copilot_load_session', { skill_id: skillId })
}

/** Applies a `compiler/loop_suggestion.py` finding — a one-click "generalize this to a loop"
 *  suggestion (deterministic, no LLM). One atomic document write server-side
 *  (`apply_for_each_loop_suggestion`), one undo entry, logged with source="for_each_suggestion"
 *  in the same edits.jsonl every other proposal decision uses. Refuses with `suggestion_stale`
 *  if the workflow changed since this was shown.
 *
 *  `removeRedundantClick` (default true) answers the SEPARATE "remove this leftover click
 *  too?" popup — only relevant, and only ever shown, when `suggestion.redundant_click_key` is
 *  set. Ignored server-side otherwise. */
export function acceptForEachSuggestion(
  skillId: string,
  suggestion: ForEachSuggestion,
  removeRedundantClick = true,
): Promise<WorkflowRevalidationResponse> {
  return cmd('accept_for_each_suggestion', {
    skill_id: skillId,
    suggestion,
    remove_redundant_click: removeRedundantClick,
  })
}

/** Changes nothing in the compiled skill — logs the dismissal so this exact suggestion is
 *  excluded from the next compile's findings (`loop_suggestion.py::filter_rejected`). */
export function rejectForEachSuggestion(skillId: string, suggestion: ForEachSuggestion): Promise<{ ok: boolean }> {
  return cmd('reject_for_each_suggestion', { skill_id: skillId, suggestion })
}

// ── Verified retest (BUILD-26 stage e) ───────────────────────────────────────────────────────
// Two-phase: call with confirmed=false first to get the irreversible-step count for a confirm
// prompt (no build, no browser); confirmed=true actually rebuilds + retests. cmd_copilot_verify
// delegates to cmd_build_skill_package / cmd_test_workflow server-side, so their own progress
// events (kind: 'skill_package_build' / 'workflow_test') arrive on the same channel alongside the
// verify command's own 'copilot_verify' phase — onLog is handed all three.
