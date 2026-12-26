/** Mirrors backend `app/editor/dto.py` JSON shape. */

export type StepFlags = {
  is_destructive: boolean
  is_scroll: boolean
  generic_intent: boolean
}

export type FrameDTO = {
  label: string
  offset_ms: number
  url: string | null
}

export type StepScreenshotDTO = {
  full_url: string | null
  element_url: string | null
  scroll_url: string | null
  bbox: Record<string, number>
  viewport: string
  scroll_position: string
  frames: FrameDTO[]
  default_frame_label: string | null
}

/** A single identity_bundle signal, projected for display — the durability/orthogonality/
 * uniqueness/source metadata the runtime resolver actually keys off (see
 * conxa_compile.compiler.selector_grammar.signals_to_display_list). */
export type IdentityEngineEntry = {
  selector: string
  engine: string
  durability: number
  orthogonality_class: string
  unique_at_compile: boolean
  source: string
}

/** Plain-language recovery ladder — read-only projection of the persisted RecoveryBlock.
 * Tunables are policy-owned (predictable recovery, not per-step drift); patch_gate.py never
 * accepts a `recovery_view` patch key. */
export type RecoveryView = {
  strategies: string[]
  max_attempts: number
  confidence_threshold: number
  require_diverse_attempts: boolean
  anchors: Record<string, unknown>[]
}

/** "What was recorded" — read-only subset of identity_bundle.fingerprint + frame/shadow depth,
 * the resolver's scoring oracle. Empty object when the step has no identity_bundle. */
export type FingerprintView = {
  role: string
  tag: string
  inner_text: string
  aria_label: string
  name: string
  placeholder: string
  label_text: string
  data_testid: string
  input_type: string
  position_hint: Record<string, unknown>
  frame_depth: number
  shadow_depth: number
  destructive: boolean
  /** Diagnostics-tier only — integrity hashes, never editable, not shown at Review tier. */
  stable_hash: string
  compat_fingerprint: string
}

export type HandlerHintsView = {
  has_hover_chain: boolean
  hover_chain_len: number
  virtualized_container: string
  allow_forced_action: boolean
}

/** Drives step-row safety badges. */
export type SafetyView = {
  destructive: boolean
  allow_forced_action: boolean
  has_hover_chain: boolean
}

/** {kind, probe, step_count} for a branch action (if_present/try_dismiss/wait_for_one_of —
 * EXEC-1), plus kind-specific extras: try_dismiss's `candidates` (selector strings) and
 * wait_for_one_of's `options` ({selector, step_count}[] — per-option nested bodies are
 * read-only this pass, see BranchBodyEditor.tsx). */
export type BranchSummary = {
  kind: 'if_present' | 'try_dismiss' | 'wait_for_one_of'
  probe: string
  step_count: number
  candidates?: string[]
  options?: { selector: string; step_count: number }[]
}

export type StepEditorDTO = {
  id: string
  step_index: number
  human_readable_description: string
  action_type: string
  action_payload: Record<string, unknown>
  action_spec: Record<string, unknown>
  semantic_description?: string
  intent: string
  final_intent: string
  url: string
  frame: Record<string, unknown>
  /** Which browser tab this step runs on — empty means the initial tab. */
  tab?: { id: string; index?: number; opened_by?: 'initial' | 'site' | 'user'; opener_tab?: string | null; url?: string }
  target: Record<string, unknown>
  selectors: Record<string, unknown>
  compiled_selectors?: string[]
  identity_engines?: IdentityEngineEntry[]
  /** Step-level rollup of identity signal quality (0-1); null when there's no identity_bundle. */
  compile_confidence?: number | null
  anchors_signals: Record<string, unknown>[]
  anchors_recovery: Record<string, unknown>[]
  validation: {
    wait_for: Record<string, unknown>
    success_conditions: Record<string, unknown>
    assertions: Record<string, unknown>[]
  }
  recovery: Record<string, unknown>
  value: unknown
  scroll_mode: string | null
  scroll_selector: string | null
  scroll_amount: number | null
  input_binding: string | null
  screenshot: StepScreenshotDTO
  editable_fields: Record<string, boolean>
  flags: StepFlags
  parameter_bindings: Record<string, unknown>[]
  check_kind?: string
  check_pattern?: string
  check_threshold?: number
  check_selector?: string
  check_text?: string
  /** The answer an agent span may return (what the removed ai_review step did) — None/absent unless the span asks. */
  agent_span_answer_schema?: Record<string, unknown> | null
  agent_span_output_name?: string | null
  agent_span_on_failure?: string | null
  agent_span_default_value?: unknown
  agent_span_attach?: string[] | null
  wait_until_kind?: string | null
  call_workflow_inputs?: Record<string, string> | null
  call_workflow_outputs?: Record<string, string> | null
  wait_until_timeout_ms?: number | null
  wait_until_on_timeout?: string | null
  /** Engine v2 C4: an agent span's own config (the goal rides `value`). Absent on every other step kind. */
  agent_span_allowed?: string[] | null
  agent_span_until?: { type?: string; target?: string } | null
  agent_span_budget?: { actions?: number; seconds?: number } | null
  agent_span_on_budget?: string | null
  /** BUILD-51: run only when an input says so / what to do when the bound record is gone / what an
   * `extract` step reads. Empty or null when the step has none. */
  run_if?: { input?: string; op?: string; value?: string }
  on_missing?: string | null
  may_be_missing?: boolean
  extract?: { source?: string; attribute?: string; pattern?: string; shape?: string; max_rows?: number; below_heading?: boolean; whole_list?: boolean; rows_selector?: string; column?: string; button_classes?: string[] }
  entity_binding?: Record<string, unknown>
  /** Read-only visibility additions — the 2026-07-10 Human Edit vs. Skill Package redesign.
   * None of these accept edits; patch_gate.py (conxa_compile/editor) is the sole write path. */
  recovery_view: RecoveryView | Record<string, never>
  fingerprint: FingerprintView | Record<string, never>
  handler_hints_view: HandlerHintsView | Record<string, never>
  safety: SafetyView
  branch_summary: BranchSummary | null
  /** Nested body steps (if_present only), addressed by a path-based `id`
   * (`{skill_id}:{step_index}.branch.steps[{j}]`) for patch_gate path-addressed edits. */
  branch_steps: StepEditorDTO[]
  /** {kind: 'try_dismiss', container_signal} when the recorder flagged this step's target as
   * sitting inside an optional interstitial (recording-next-steps.md Priority 2) and a human
   * hasn't confirmed it yet — drives the "treat as optional?" suggestion. null once confirmed
   * (confirmOptionalInterstitial clears it) or for ordinary steps. */
  optional_hint: { kind: 'try_dismiss'; container_signal: string } | null
  /** Set only for a `for_each` step (EXEC-38); null otherwise. Read-only visibility — same
   * "no dedicated authoring UI yet" caveat as branch_summary (see TODO.md EXEC-38-UI). Without
   * this a loop's wrapped body (e.g. from accepting a ForEachSuggestionBanner suggestion)
   * disappears from the step list entirely, looking exactly like the wrapped steps were deleted. */
  for_each_summary: {
    container_selector: string
    items: string
    as: string
    max_iterations: number | null
    on_row_error: string
    step_count: number
  } | null
  /** Nested body steps for a `for_each` step, same path-addressed `id` shape as branch_steps
   * (`{skill_id}:{step_index}.for_each.steps[{j}]`). Read-only. */
  for_each_steps: StepEditorDTO[]
}

export type SuggestionItem = {
  step_index: number
  severity: 'info' | 'warn' | 'error'
  code: string
  message: string
}

/** Compile-time semantic understanding of the workflow (WorkflowIntentGraph, verbatim) — the
 * compiled "plan": goal, per-step intent + verification anchor, decision points, expected end
 * state. Computed at compile time but never surfaced to Human Edit before this redesign. */
export type IntentGraph = {
  goal?: string
  steps?: { index: number; intent: string; verification_anchor: string }[]
  decision_points?: Record<string, unknown>[]
  expected_end_state?: Record<string, unknown>
}

/** Workflow-level compile-health summary — derived from compile_report + meta. */
export type CompileHealth = {
  status?: string
  steps_total?: number
  min_confidence?: number
  steps_with_warnings?: number
  steps_below_threshold?: number[]
  required_runtime?: string
  compiler_policy_version?: string
  structural_fingerprint_present?: boolean
  /** Diagnostics-tier only — provider/router telemetry from compile time. */
  llm_router_stats?: Record<string, unknown>
  /** What each model guard dropped, changed or added at compile and review time, per call
   *  (conxa_compile/llm/model_ledger.py). A call with nothing counted is absent. */
  model_ledger?: Record<string, { dropped: number; changed: number; added: number }>
  /** One-click "generalize this to a loop" suggestion(s) — compiler/loop_suggestion.py.
   *  Deterministic (no LLM); already excludes anything this skill's reviewer previously
   *  rejected. See ForEachSuggestionBanner.tsx. */
  for_each_suggestions?: ForEachSuggestion[]
}

/** A `compiler/loop_suggestion.py::detect_download_upload_loop_candidates` finding — accept via
 *  `acceptForEachSuggestion`, reject via `rejectForEachSuggestion` (api/workflowApi.ts). */
export type ForEachSuggestion = {
  id: string
  kind: string
  wrap_start_key: string
  wrap_end_key: string
  upload_step_key: string
  template_literal: string
  suggested_input_name: string
  as_name: string
  why: string
  preview: { before: string; after: string }
  /** Set when a hardcoded click on the recorded file (immediately before the loop's per-item
   *  navigate) is never wrapped into the loop body — the navigate already overrides whatever
   *  it picked. Whether it's also removed (vs. left as an inert standalone step) is a
   *  SEPARATE Yes/No question, asked only once this suggestion's own loop question is
   *  answered Yes — see ReviewQuestionsDialog.tsx and workflow_mutations.py's
   *  `remove_redundant_click` param. */
  redundant_click_key?: string
  /** Deterministic (no LLM), one-sentence copy for that second question — set only
   *  alongside redundant_click_key. */
  redundant_click_why?: string
}

export type WorkflowResponse = {
  skill_id: string
  package_meta: Record<string, unknown>
  inputs: Record<string, unknown>[]
  steps: StepEditorDTO[]
  suggestions: SuggestionItem[]
  asset_base_url: string
  intent_graph: IntentGraph | Record<string, never>
  compile_health: CompileHealth | Record<string, never>
  popup_answers?: { signature: { title?: string }; choice: string; fills?: Record<string, string> }[]
}

/** Common shape returned by workflow-editor mutation endpoints (`patch_step`,
 * `insert_step`, `undo_workflow`, etc.) — all return
 * the skill_id, the (possibly partial) package meta, and the refreshed workflow. */
type WorkflowMutationBase = {
  skill_id: string
  meta: Record<string, unknown>
  workflow: WorkflowResponse
}

/** Mutations that re-run validation and report undo/redo availability
 * (`patch_step`). */
export type WorkflowRevalidationResponse = WorkflowMutationBase & {
  revalidation: Record<string, unknown>
  can_undo?: boolean
  can_redo?: boolean
}

/** Structural mutations that report undo/redo availability but don't
 * revalidate (`reorder_steps`, `insert_step`, `delete_step`). */
export type WorkflowStepMutationResponse = WorkflowMutationBase & {
  can_undo?: boolean
  can_redo?: boolean
}

/** undo_workflow / redo_workflow — like WorkflowRevalidationResponse but
 * can_undo/can_redo are always present (not optional). */
export type WorkflowUndoRedoResponse = WorkflowMutationBase & {
  revalidation: Record<string, unknown>
  can_undo: boolean
  can_redo: boolean
}
