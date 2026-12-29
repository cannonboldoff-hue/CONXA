import { cmd } from '@/lib/ipc'
import type { ForEachSuggestion, WorkflowRevalidationResponse } from '../types/workflow'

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
