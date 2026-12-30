import type { StepEditorDTO } from '../../types/workflow'
import { type AssertionDraft } from '@/components/validation/AssertionEditor'
import { anchorRowsFromObjects, parseAnchorRows } from '@/lib/anchors'

export type FormValues = {
  intent: string
  url: string
  scroll_mode: 'scroll_only' | 'scroll_to_locate'
  scroll_amount: string
  scroll_selector: string
  selectors: string[]
  value: string
  css: string
  aria: string
  text_based: string
  xpath: string
  anchors: string[]
  check_kind: string
  check_pattern: string
  check_threshold: string
  check_selector: string
  check_text: string
  agent_span_answer_preset: 'none' | 'confirm' | 'yes_no' | 'text' | 'choice' | 'custom'
  agent_span_attach: string
  wait_until_kind: 'element_visible' | 'element_hidden' | 'text_visible' | 'url_contains' | 'load_state'
  wait_until_timeout_s: string
  call_inputs_text: string
  call_outputs_text: string
  wait_until_on_timeout: 'fail' | 'continue'
  agent_span_answer_json: string
  agent_span_output_name: string
  agent_span_on_failure: 'abort' | 'use_default' | 'continue'
  agent_span_default_value: string
  agent_span_allowed: string[]
  agent_span_until_type: 'none' | 'text_present' | 'text_absent' | 'url_changed' | 'url_pattern' | 'state_changed'
  agent_span_until_target: string
  agent_span_actions: string
  agent_span_seconds: string
  assertions: AssertionDraft[]
  // BUILD-51: when a step runs, what to do when its record is gone, and what an extract step reads
  run_if_input: string
  run_if_op: 'not_empty' | 'equals' | 'not_equals'
  run_if_value: string
  on_missing: '' | 'skip' | 'ask' | 'fail'
  may_be_missing: boolean
  extract_source: 'text' | 'value' | 'attribute'
  extract_attribute: string
  extract_pattern: string
  /** The person's "can't be undone" answer (EZ-70b); written as `consequence` through patch_step. */
  cannot_undo: boolean
}

// call_workflow: the two name maps are edited as one `name = value` per line.
function mapToLines(map: Record<string, string> | null | undefined): string {
  return Object.entries(map || {}).map(([k, v]) => `${k} = ${v}`).join('\n')
}

// Returns null when a line is not `name = value` (the name must start with a letter).
function linesToMap(text: string): Record<string, string> | null {
  const out: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const eq = line.indexOf('=')
    const key = eq < 0 ? '' : line.slice(0, eq).trim()
    const value = eq < 0 ? '' : line.slice(eq + 1).trim()
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) || !value) return null
    out[key] = value
  }
  return out
}

// Canonical shapes the answer preset picker offers — 'custom' isn't a real option, it's what
// defaultsFromStep falls back to when a saved schema doesn't match any preset, so the raw JSON
// textarea (always editable underneath) is the source of truth rather than the picker.
// 'confirm' is the "a person says yes first" question: its only valid answer is yes, and a no ends the run.
export const SPAN_ANSWER_PRESETS: Record<'confirm' | 'yes_no' | 'text' | 'choice' | 'none', Record<string, unknown> | null> = {
  confirm: {
    type: 'object',
    required: ['confirmed'],
    properties: { confirmed: { type: 'boolean', enum: [true] } },
  },
  yes_no: {
    type: 'object',
    required: ['answer', 'why'],
    properties: { answer: { type: 'string', enum: ['yes', 'no'] }, why: { type: 'string' } },
  },
  text: {
    type: 'object',
    required: ['value'],
    properties: { value: { type: 'string' } },
  },
  // One pick from a fixed list: edit the enum below. A later step reads it as {{<name>_choice}}.
  choice: {
    type: 'object',
    required: ['choice'],
    properties: { choice: { type: 'string', enum: ['option_a', 'option_b'] } },
  },
  none: null,
}

function presetForSpanAnswer(schema: unknown): FormValues['agent_span_answer_preset'] {
  if (!schema || typeof schema !== 'object') return 'none'
  const json = JSON.stringify(schema)
  for (const key of ['confirm', 'yes_no', 'text', 'choice'] as const) {
    if (JSON.stringify(SPAN_ANSWER_PRESETS[key]) === json) return key
  }
  return 'custom'
}

// Every action the agent can be given (runtime/app/runs/agent_span.js ALLOWED_KINDS); done, give up, wait and
// read page text are always available.
export const SPAN_ACTION_KINDS: ReadonlyArray<{ kind: string; label: string }> = [
  { kind: 'click', label: 'Click' },
  { kind: 'fill', label: 'Type into a field' },
  { kind: 'select', label: 'Pick from a list' },
  { kind: 'scroll', label: 'Scroll' },
  { kind: 'send_keys', label: 'Press a key' },
  { kind: 'navigate', label: 'Go to an address' },
  { kind: 'go_back', label: 'Go back' },
  { kind: 'open_tab', label: 'Open a tab' },
  { kind: 'switch_tab', label: 'Switch tab' },
  { kind: 'close_tab', label: 'Close a tab' },
]

export const emptyForm: FormValues = {
  intent: '',
  url: '',
  scroll_mode: 'scroll_only',
  scroll_amount: '',
  scroll_selector: '',
  selectors: [''],
  value: '',
  css: '',
  aria: '',
  text_based: '',
  xpath: '',
  anchors: [''],
  check_kind: 'url',
  check_pattern: '',
  check_threshold: '0.9',
  check_selector: '',
  check_text: '',
  agent_span_answer_preset: 'none',
  agent_span_answer_json: '',
  agent_span_output_name: '',
  agent_span_on_failure: 'abort',
  agent_span_default_value: '',
  agent_span_attach: '',
  wait_until_kind: 'load_state',
  wait_until_timeout_s: '30',
  call_inputs_text: '',
  call_outputs_text: '',
  wait_until_on_timeout: 'fail',
  agent_span_allowed: SPAN_ACTION_KINDS.map((a) => a.kind),
  agent_span_until_type: 'none',
  agent_span_until_target: '',
  agent_span_actions: '25',
  agent_span_seconds: '600',
  assertions: [],
  run_if_input: '',
  run_if_op: 'not_empty',
  run_if_value: '',
  on_missing: '',
  may_be_missing: false,
  extract_source: 'text',
  extract_attribute: '',
  extract_pattern: '',
  cannot_undo: false,
}

export const URL_CHECK_KINDS = new Set(['url', 'url_exact', 'url_must_be'])

export const EXACT_URL_CHECK_KINDS = new Set(['url_exact', 'url_must_be'])

export function frameChainFromStep(step: StepEditorDTO): Record<string, unknown>[] {
  const frame = step.frame || {}
  const chain = Array.isArray(frame.chain) ? frame.chain : []
  return chain.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
}

export function defaultsFromStep(step: StepEditorDTO): FormValues {
  const tgt = step.target as { primary_selector?: string; fallback_selectors?: string[] }
  const sel = step.selectors as { css?: string; aria?: string; text_based?: string; xpath?: string }
  const compiledSelectors = Array.isArray(step.compiled_selectors)
    ? step.compiled_selectors.map((selector) => String(selector || '').trim()).filter(Boolean)
    : []
  const targetSelectors = [String(tgt.primary_selector || ''), ...(tgt.fallback_selectors || [])].filter(
    (selector, index, arr) => index === 0 || Boolean(selector) || arr.length === 1,
  )
  const actionPayload = step.action_payload || {}
  const anc = anchorRowsFromObjects(step.anchors_signals || [])
  return {
    // Show the workflow-intent graph's readable sentence when present (same source as the
    // Workflow plan panel); fall back to the machine token for steps compiled before
    // prose existed. Edits go back as `semantic_description` patches, never as `intent`.
    intent: step.semantic_description?.trim() || step.intent || step.final_intent || '',
    url: step.url || '',
    scroll_mode: step.scroll_mode === 'scroll_to_locate' ? 'scroll_to_locate' : 'scroll_only',
    scroll_amount: step.scroll_amount === null || step.scroll_amount === undefined ? '' : String(step.scroll_amount),
    scroll_selector: String(step.scroll_selector || ''),
    selectors: targetSelectors.some(Boolean) ? targetSelectors : (compiledSelectors.length > 0 ? compiledSelectors : ['']),
    value:
      typeof step.value === 'string'
        ? step.value
        : typeof actionPayload.value === 'string'
          ? actionPayload.value
          : actionPayload.ms !== undefined && actionPayload.ms !== null
            ? String(actionPayload.ms)
            : step.value !== undefined && step.value !== null
              ? String(step.value)
              : '',
    css: String(sel.css || ''),
    aria: String(sel.aria || ''),
    text_based: String(sel.text_based || ''),
    xpath: String(sel.xpath || ''),
    anchors: anc.length > 0 ? anc : [''],
    check_kind: String(step.check_kind || 'url'),
    check_pattern: String(step.check_pattern || ''),
    check_threshold: String(step.check_threshold ?? 0.9),
    check_selector: String(step.check_selector || ''),
    check_text: String(step.check_text || ''),
    agent_span_answer_preset: presetForSpanAnswer(step.agent_span_answer_schema),
    agent_span_answer_json: step.agent_span_answer_schema
      ? JSON.stringify(step.agent_span_answer_schema, null, 2)
      : '',
    agent_span_output_name: String(step.agent_span_output_name || ''),
    agent_span_on_failure: (step.agent_span_on_failure as FormValues['agent_span_on_failure']) || 'abort',
    agent_span_attach: Array.isArray(step.agent_span_attach) ? step.agent_span_attach.join(', ') : '',
    wait_until_kind: (step.wait_until_kind as FormValues['wait_until_kind']) || 'load_state',
    wait_until_timeout_s: String(Math.round((step.wait_until_timeout_ms ?? 30000) / 1000)),
    call_inputs_text: mapToLines(step.call_workflow_inputs),
    call_outputs_text: mapToLines(step.call_workflow_outputs),
    wait_until_on_timeout: step.wait_until_on_timeout === 'continue' ? 'continue' : 'fail',
    // An empty list is a question-only span, so it is kept as is when the step has an answer.
    agent_span_allowed: Array.isArray(step.agent_span_allowed)
      && (step.agent_span_allowed.length > 0 || step.agent_span_answer_schema)
      ? step.agent_span_allowed
      : SPAN_ACTION_KINDS.map((a) => a.kind),
    agent_span_until_type: (step.agent_span_until?.type as FormValues['agent_span_until_type']) || 'none',
    agent_span_until_target: String(step.agent_span_until?.target || ''),
    agent_span_actions: String(step.agent_span_budget?.actions ?? 25),
    agent_span_seconds: String(step.agent_span_budget?.seconds ?? 600),
    agent_span_default_value:
      step.agent_span_default_value === undefined || step.agent_span_default_value === null
        ? ''
        : typeof step.agent_span_default_value === 'string'
          ? step.agent_span_default_value
          : JSON.stringify(step.agent_span_default_value),
    assertions: (step.validation.assertions || []) as AssertionDraft[],
    run_if_input: String(step.run_if?.input || ''),
    run_if_op: (step.run_if?.op as FormValues['run_if_op']) || 'not_empty',
    run_if_value: String(step.run_if?.value || ''),
    on_missing: (step.on_missing as FormValues['on_missing']) || '',
    may_be_missing: step.may_be_missing === true,
    extract_source: (step.extract?.source as FormValues['extract_source']) || 'text',
    extract_attribute: String(step.extract?.attribute || ''),
    extract_pattern: String(step.extract?.pattern || ''),
    cannot_undo: Boolean(step.safety?.destructive),
  }
}

/** The part of a patch every element step shares: its run condition and its "record is gone" choice.
 *  Sent only when there is something to set or something to clear, so a step that never had one is not
 *  touched. The patch gate refuses a condition on a confirmation or hand-over, so those never get here. */
function conditionPatch(step: StepEditorDTO, values: FormValues): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  const input = values.run_if_input.trim()
  if (input || step.run_if?.input) {
    patch.run_if = input
      ? {
          input,
          op: values.run_if_op,
          ...(values.run_if_op === 'equals' || values.run_if_op === 'not_equals' ? { value: values.run_if_value } : {}),
        }
      : {}
  }
  if (Object.keys(step.entity_binding || {}).length) patch.on_missing = values.on_missing
  return patch
}

export function stepActionKind(step: StepEditorDTO): string {
  return step.action_type.trim().toLowerCase().replace(/-/g, '_')
}

export function actionSpecFlag(step: StepEditorDTO, key: string): boolean {
  return Boolean((step.action_spec || {})[key])
}

export function actionValueLabel(step: StepEditorDTO): string {
  const raw = (step.action_spec || {}).value_label
  return typeof raw === 'string' && raw.trim() ? raw : 'Value'
}

function parseScrollAmount(raw: string): number {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('Scroll amount is required')
  if (!/^-?\d+$/.test(trimmed)) throw new Error('Scroll amount must be a whole number')
  return Number.parseInt(trimmed, 10)
}

export class FieldError extends Error {
  field: keyof FormValues
  constructor(field: keyof FormValues, message: string) {
    super(message)
    this.field = field
  }
}

/** The whole patch this step's form stands for. Pure: Save runs it on the typed values and on the saved ones, and
 * sends only the difference (lib/stepPatch.ts). */
// Kinds whose patch gate refuses a `consequence` key (patch_gate's per-kind allowed-key sets). A marker is read-only.
const CONSEQUENCE_REFUSED_KINDS = new Set([
  'navigate', 'scroll', 'wait', 'wait_until', 'screenshot', 'call_workflow', 'clipboard_write', 'clipboard_read',
  'branch', 'for_each', 'outcome_fork', 'handover', 'agent_span', 'check', 'assert',
])

export function canSetConsequence(step: StepEditorDTO): boolean {
  return !actionSpecFlag(step, 'marker') && !step.flags.is_scroll && !CONSEQUENCE_REFUSED_KINDS.has(stepActionKind(step))
}

export function buildStepPatch(step: StepEditorDTO, values: FormValues): Record<string, unknown> {
  const editable = step.editable_fields
  const canEditField = (key: string) => editable[key] !== false
  const actionKind = stepActionKind(step)
  const isCheckStep = actionKind === 'check' || actionKind === 'assert'
  const isNavigateStep = actionKind === 'navigate'
  if (isNavigateStep) {
    const url = values.url.trim()
    if (!/^https?:\/\//i.test(url)) {
      throw new FieldError('url', 'Navigate URL must start with http:// or https://')
    }
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      url,
      action: {
        action: 'navigate',
        url,
      },
      validation: {
        wait_for: { type: 'url_change', target: url, timeout: 60000 },
        success_conditions: { url },
      },
    }
    if (canEditField('validation')) {
      patch.validation = { ...(patch.validation as Record<string, unknown>), assertions: values.assertions }
    }
    return patch
  }
  if (actionKind === 'call_workflow') {
    const callee = values.value.trim()
    const given = linesToMap(values.call_inputs_text)
    const asked = linesToMap(values.call_outputs_text)
    const problem = !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(callee)
      ? 'Say which workflow to call (its id: letters, numbers, - and _)'
      : given === null
        ? 'Inputs: use one `name = value` per line'
        : asked === null || Object.values(asked).some((v) => !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(v))
          ? 'Results: use one `name_in_that_workflow = your_name` per line (your name: letters, numbers, _)'
          : ''
    if (problem) {
      throw new FieldError('value', problem)
    }
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      value: callee,
      action: { action: 'call_workflow', value: callee },
      call_workflow_inputs: given,
      call_workflow_outputs: asked,
      ...conditionPatch(step, values),
    }
    return patch
  }
  if (actionKind === 'clipboard_write' || actionKind === 'clipboard_read') {
    const what = values.value.trim()
    if (!what || (actionKind === 'clipboard_read' && !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(what))) {
      throw new FieldError('value', actionKind === 'clipboard_read'
        ? 'Use a name made of letters, numbers and underscores, starting with a letter'
        : 'Say what text to copy')
    }
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      value: what,
      action: { action: actionKind, value: what },
      ...conditionPatch(step, values),
    }
    return patch
  }
  if (actionKind === 'agent_span') {
    const goal = values.value.trim()
    const untilType = values.agent_span_until_type
    const untilTarget = values.agent_span_until_target.trim()
    const actions = Number(values.agent_span_actions)
    const seconds = Number(values.agent_span_seconds)
    type SpanField = 'value' | 'agent_span_until_target' | 'agent_span_actions' | 'agent_span_seconds' | 'agent_span_allowed' | 'agent_span_answer_json' | 'agent_span_default_value'
    const fail = (field: SpanField, message: string): never => {
      throw new FieldError(field, message)
    }
    if (!goal) fail('value', 'Say what the agent should get done')
    let answerSchema: Record<string, unknown> | null = null
    const answerText = values.agent_span_answer_preset === 'none' ? '' : (values.agent_span_answer_json ?? '').trim()
    if (answerText) {
      try {
        const parsed = JSON.parse(answerText) as unknown
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
        answerSchema = parsed as Record<string, unknown>
      } catch {
        fail('agent_span_answer_json', 'The expected answer must be valid JSON (an object)')
      }
    }
    if (!values.agent_span_allowed.length && !answerSchema) fail('agent_span_allowed', 'Allow at least one action, or ask for an answer')
    const needsTarget = untilType !== 'none' && untilType !== 'state_changed' && untilType !== 'url_changed'
    if (needsTarget && !untilTarget) fail('agent_span_until_target', 'Say how to tell the goal is reached')
    if (!Number.isInteger(actions) || actions < 1 || actions > 100) fail('agent_span_actions', 'Actions must be a whole number from 1 to 100')
    if (!Number.isFinite(seconds) || seconds < 10 || seconds > 1800) fail('agent_span_seconds', 'Time must be between 10 and 1800 seconds')
    const onFailure = values.agent_span_on_failure
    if (answerSchema && onFailure === 'use_default' && !values.agent_span_default_value.trim()) {
      fail('agent_span_default_value', 'A default value is required when "Use a default value" is selected')
    }
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      value: goal,
      action: { action: 'agent_span', value: goal },
      agent_span_allowed: values.agent_span_allowed,
      agent_span_until: untilType === 'none' ? null : needsTarget ? { type: untilType, target: untilTarget } : { type: untilType },
      agent_span_budget: { actions, seconds: Math.round(seconds) },
      agent_span_on_budget: 'fail',
      agent_span_answer_schema: answerSchema,
      agent_span_output_name: values.agent_span_output_name.trim(),
      agent_span_on_failure: onFailure,
      agent_span_attach: values.agent_span_attach.split(',').map((n) => n.trim()).filter(Boolean),
    }
    if (answerSchema && onFailure === 'use_default') {
      // A default value is free-form: an author typing `{"answer":"no"}` gets a real object
      // bound back into inputs on failure; plain text (e.g. `no`) is kept as a string.
      let defaultValue: unknown = values.agent_span_default_value
      try { defaultValue = JSON.parse(values.agent_span_default_value) } catch { /* keep raw string */ }
      patch.agent_span_default_value = defaultValue
    }
    return patch
  }
  if (actionKind === 'wait_until') {
    const what = values.value.trim()
    if (!what) {
      throw new FieldError('value', 'Say what to wait for')
    }
    const seconds = Number(values.wait_until_timeout_s)
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 120) {
      throw new FieldError('wait_until_timeout_s', 'Wait time must be between 1 and 120 seconds')
    }
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      value: what,
      action: { action: 'wait_until', value: what },
      wait_until_kind: values.wait_until_kind,
      wait_until_timeout_ms: Math.round(seconds * 1000),
      wait_until_on_timeout: values.wait_until_on_timeout,
      ...conditionPatch(step, values),
    }
    return patch
  }
  if (actionKind === 'wait') {
    const rawMs = values.value.trim() || '1000'
    if (!/^\d+$/.test(rawMs)) {
      throw new FieldError('value', 'Wait milliseconds must be a non-negative whole number')
    }
    const ms = Number.parseInt(rawMs, 10)
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      value: String(ms),
      action: {
        action: 'wait',
        ms,
        value: String(ms),
      },
    }
    if (canEditField('validation')) patch.validation = { assertions: values.assertions }
    return patch
  }
  if (actionKind === 'screenshot') {
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      action: {
        action: 'screenshot',
      },
    }
    if (canEditField('validation')) patch.validation = { assertions: values.assertions }
    return patch
  }
  if (isCheckStep) {
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      action: {
        action: actionKind,
      },
      check_kind: values.check_kind,
    }
    if (URL_CHECK_KINDS.has(values.check_kind)) {
      patch.check_pattern = values.check_pattern
      patch.signals = { anchors: [] }
      patch.recovery = { anchors: [] }
    }
    else if (values.check_kind === 'snapshot') patch.check_threshold = Number(values.check_threshold)
    else if (values.check_kind === 'selector') patch.check_selector = values.check_selector
    else if (values.check_kind === 'text') patch.check_text = values.check_text
    if (canEditField('validation')) patch.validation = { assertions: values.assertions }
    return patch
  }
  if (actionKind === 'extract') {
    const name = values.value.trim()
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) {
      throw new FieldError('value', 'The result name must start with a letter and use only letters, numbers and underscores')
    }
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      value: name,
      extract: {
        source: values.extract_source,
        // A table or list read keeps its shape: this form edits one value's source and pattern only.
        ...(step.extract?.shape === 'rows' ? { shape: 'rows', max_rows: step.extract.max_rows ?? 50, ...(step.extract.button_classes?.length ? { button_classes: step.extract.button_classes } : {}), ...(step.extract.below_heading ? { below_heading: true } : {}), ...(step.extract.whole_list ? { whole_list: true, rows_selector: step.extract.rows_selector } : {}) } : {}),
        ...(step.extract?.column ? { column: step.extract.column } : {}),
        ...(values.extract_source === 'attribute' ? { attribute: values.extract_attribute.trim() } : {}),
        ...(values.extract_pattern.trim() ? { pattern: values.extract_pattern.trim() } : {}),
      },
      ...conditionPatch(step, values),
    }
    if (canEditField('validation')) patch.validation = { assertions: values.assertions }
    return patch
  }
  if (step.flags.is_scroll) {
    const patch: Record<string, unknown> = {
      semantic_description: values.intent,
      action: {
        action: 'scroll',
      },
    }
    if (values.scroll_mode === 'scroll_to_locate') {
      const selector = values.scroll_selector.trim()
      if (!selector) {
        throw new FieldError('scroll_selector', 'Scroll target selector is required')
      }
      patch.action = {
        action: 'scroll',
        selector,
      }
    } else {
      const scrollAmount = parseScrollAmount(values.scroll_amount)
      patch.action = {
        action: 'scroll',
        delta: scrollAmount,
      }
    }
    if (canEditField('validation')) patch.validation = { assertions: values.assertions }
    return patch
  }
  const selectors = values.selectors
    .map((s) => s.trim())
    .filter(Boolean)
  const primarySelector = selectors[0] || ''
  const fallbackSelectors = selectors.slice(1)
  const anchors = parseAnchorRows(values.anchors)
  // Only what was edited is sent, so a value or name edit writes exactly what chat's same edit writes; sending the
  // untouched address fields too turned `action` into an object and re-derived recovery (BUILD-105 (2)).
  const shown = defaultsFromStep(step)
  const edited = (...keys: (keyof FormValues)[]) => keys.some((k) => JSON.stringify(values[k]) !== JSON.stringify(shown[k]))
  const addressEdited = edited('selectors', 'css', 'aria', 'text_based', 'xpath', 'anchors')
  const patch: Record<string, unknown> = {}
  if (edited('intent')) patch.semantic_description = values.intent
  if (addressEdited) {
    patch.action = { action: actionKind }
    patch.target = { primary_selector: primarySelector, fallback_selectors: fallbackSelectors }
    patch.signals = {
      selectors: {
        css: values.css || primarySelector,
        aria: values.aria,
        text_based: values.text_based,
        xpath: values.xpath,
      },
      anchors,
    }
  }
  if (canEditField('value') && edited('value')) {
    patch.value = values.value
    if (addressEdited) patch.action = { action: actionKind, value: values.value }
  }
  if (canEditField('validation') && edited('assertions')) patch.validation = { assertions: values.assertions }
  if (edited('run_if_input', 'run_if_op', 'run_if_value', 'on_missing')) Object.assign(patch, conditionPatch(step, values))
  if (edited('may_be_missing')) patch.may_be_missing = values.may_be_missing
  if (canSetConsequence(step) && edited('cannot_undo')) patch.consequence = values.cannot_undo ? 'irreversible' : 'reversible'
  return patch
}
