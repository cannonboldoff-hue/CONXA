import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useState } from 'react'
import { changedOnly } from '../lib/stepPatch'
import { FormProvider, useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import type { StepEditorDTO, WorkflowResponse } from '../types/workflow'
import { patchStep, errorMessage } from '../api/workflowApi'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { InfoHint } from '@/components/ui/info-hint'
import { editorHelp } from '@/lib/editorHelp'
import { fieldSelectClass, fieldTextareaClass } from '@/lib/fieldStyles'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { ChevronRight, Trash2 } from 'lucide-react'
import { hasInvalidAssertions } from '@/components/validation/AssertionEditor'
import { ElementFingerprintCard } from '@/components/ElementFingerprintCard'
import { findUpdatedStep, visualBboxState } from '@/lib/workflowViewerHelpers'
import {
  type FormValues,
  defaultsFromStep,
  emptyForm,
  stepActionKind,
  actionSpecFlag,
  buildStepPatch,
  FieldError,
  URL_CHECK_KINDS,
  frameChainFromStep,
  EXACT_URL_CHECK_KINDS,
  actionValueLabel,
  SPAN_ACTION_KINDS,
  SPAN_ANSWER_PRESETS,
  canSetConsequence,
} from './stepForm/stepFormValues'
import { DirtySync, StepValidationPanel, PANEL_CARD_CLASS } from './stepForm/StepFormParts'

type Props = {
  step: StepEditorDTO | null
  skillId: string
  onWorkflowUpdated: (wf: WorkflowResponse) => void
  onHistoryUpdate?: (canUndo: boolean, canRedo: boolean) => void
  /** Hide the free-text selector list / CSS-ARIA-XPath channel cards / anchors, and the
   *  Validation panel. */
  hideSelectorTools?: boolean
  /** Hide the "Save step" submit button — used when an outer flow already calls
   *  `submitIfDirty()` itself, so a second, redundant manual save action isn't shown. */
  hideSubmitButton?: boolean
  /** Set when `step` is a nested for_each loop-body step instead of a top-level one — addresses
   *  the patch as `patchStep(skillId, parentStepIndex, patch, false, path)` (see
   *  `cmd_patch_step`'s `path` parameter) rather than by `step.step_index`, which for a nested
   *  step is only its LOCAL ordinal within the loop, not a position in the top-level step list.
   *  Omit for an ordinary top-level step (unchanged behavior). */
  path?: string
  /** The top-level step's real index — required alongside `path`, ignored otherwise (defaults
   *  to `step.step_index`, correct for a top-level step). */
  parentStepIndex?: number
}

export type StepConfigFormHandle = {
  /** Saves the open step form if dirty. Returns whether save succeeded or was not needed. */
  submitIfDirty: () => Promise<boolean>
}

// memo: its parent re-renders on unrelated editor state changes — memo stops this form
// (react-hook-form + several child cards) from re-rendering when none of its own props changed.
export const StepConfigForm = memo(forwardRef<StepConfigFormHandle, Props>(
  function StepConfigForm(
    { step, skillId, onWorkflowUpdated, onHistoryUpdate, hideSelectorTools, hideSubmitButton, path, parentStepIndex },
    ref,
  ) {
  // The index/path pair every patchStep call below addresses — step.step_index directly for an
  // ordinary top-level step, or the caller-supplied parent + path for a nested for_each step
  // (see this file's Props.path doc comment).
  const patchIndex = parentStepIndex ?? step?.step_index ?? 0
  const methods = useForm<FormValues>({ defaultValues: step ? defaultsFromStep(step) : emptyForm })
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const bbox = step ? visualBboxState(step) : null

  // Re-sync from the server whenever `step` gets a new reference — but only when the form has
  // no unsaved edits. `step` (HumanEditPage's currentStep) is re-derived from the workflow query
  // cache and gets a fresh reference any time that cache is replaced for ANY reason, including
  // ones unrelated to this step: a background refetch (window focus after staleTime), or a
  // sibling save on the same page (e.g. RecoveryAnchorsCard, rendered alongside this form).
  // Resetting unconditionally on every reference change silently discarded whatever the user had
  // just typed and cleared isDirty, so submitIfDirty() saw "nothing to save" and skipped the write
  // entirely — no error, edit just vanished. Genuine step switches remount this component (see
  // StepEditor's key={currentStep?.id} in HumanEditPage), giving a fresh isDirty=false form regardless of
  // this guard, so this only ever protects an in-progress edit on the step already open.
  useEffect(() => {
    if (!step) return
    if (methods.formState.isDirty) return
    methods.reset(defaultsFromStep(step))
  }, [step, methods])

  const persistStepValues = useCallback(
    async (values: FormValues, options?: { silentToast?: boolean }) => {
      if (!step) return
      const silent = options?.silentToast ?? false
      const actionKind = stepActionKind(step)
      if (actionSpecFlag(step, 'marker')) return
      const shown = defaultsFromStep(step)
      let patch: Record<string, unknown>
      try {
        patch = buildStepPatch(step, values)
      } catch (e) {
        const msg = errorMessage(e, 'Save failed')
        methods.setError(e instanceof FieldError ? e.field : 'root', { message: msg })
        if (!silent) toast.error(msg)
        throw e
      }
      let saved: Record<string, unknown> = {}
      try {
        saved = buildStepPatch(step, shown)
      } catch {
        // the saved step itself would not pass the form's rules: send everything the person now has
      }
      const changed = changedOnly(patch, saved)
      const isTextCheck = (actionKind === 'check' || actionKind === 'assert') && values.check_kind === 'text'
      // A text check is always sent whole: saving it is how an old one gets moved onto the step before it.
      if (isTextCheck) Object.assign(changed, { check_kind: patch.check_kind, check_text: patch.check_text })
      if (Object.keys(changed).length === 0) {
        methods.reset(shown) // nothing differs from the saved step: nothing to write
        return
      }
      if (step.flags.is_scroll) changed.action = patch.action // the backend needs how to scroll with any scroll edit
      try {
        const res = await patchStep(skillId, patchIndex, changed, false, path)
        onWorkflowUpdated(res.workflow)
        if (res.can_undo !== undefined) onHistoryUpdate?.(res.can_undo, res.can_redo ?? false)
        const next = findUpdatedStep(res.workflow, step.id)
        if (next) methods.reset(defaultsFromStep(next))
        if (!silent) toast.success(!next && isTextCheck ? 'Check added to the step before this one' : 'Step saved')
      } catch (e) {
        const msg = errorMessage(e, 'Save failed')
        methods.setError('root', { message: msg })
        if (!silent) toast.error(msg)
        throw e
      }
    },
    [methods, onHistoryUpdate, onWorkflowUpdated, skillId, step, patchIndex, path],
  )

  useImperativeHandle(
    ref,
    () => ({
      submitIfDirty: async () => {
        if (!step) return true
        if (!methods.formState.isDirty) return true
        return await new Promise<boolean>((resolve) => {
          void methods.handleSubmit(
            async (values) => {
              try {
                await persistStepValues(values, { silentToast: true })
                resolve(true)
              } catch {
                resolve(false)
              }
            },
            () => resolve(false),
          )()
        })
      },
    }),
    [methods, persistStepValues, step],
  )

  const selectors = useWatch({ control: methods.control, name: 'selectors' }) || ['']
  const anchors = useWatch({ control: methods.control, name: 'anchors' }) || ['']
  const checkKind = useWatch({ control: methods.control, name: 'check_kind' }) || 'url'
  const scrollMode = useWatch({ control: methods.control, name: 'scroll_mode' }) || 'scroll_only'
  const assertions = useWatch({ control: methods.control, name: 'assertions' }) || []
  const spanAnswerPreset = useWatch({ control: methods.control, name: 'agent_span_answer_preset' }) || 'none'
  const spanOnFailure = useWatch({ control: methods.control, name: 'agent_span_on_failure' }) || 'abort'
  const spanUntilType = useWatch({ control: methods.control, name: 'agent_span_until_type' }) || 'none'
  const extractSource = useWatch({ control: methods.control, name: 'extract_source' }) || 'text'
  const runIfOp = useWatch({ control: methods.control, name: 'run_if_op' }) || 'not_empty'

  if (!step) {
    return (
      <div className="text-muted-foreground flex min-h-0 min-w-0 items-center justify-center p-4 text-sm">
        Select a step to edit
      </div>
    )
  }

  const editable = step.editable_fields
  const canEdit = (key: string) => editable[key] !== false
  const actionKind = stepActionKind(step)
  const isMarkerStep = actionSpecFlag(step, 'marker')
  const actionHasSelectors = actionSpecFlag(step, 'selectors')
  const actionHasValue = actionSpecFlag(step, 'value')
  const isCheckStep = actionKind === 'check' || actionKind === 'assert'
  const isNavigateStep = actionKind === 'navigate'
  const isScrollStep = step.flags.is_scroll || actionKind === 'scroll'
  const isWaitStep = actionKind === 'wait'
  const isWaitUntilStep = actionKind === 'wait_until'
  const isAgentSpanStep = actionKind === 'agent_span'
  const isClipboardStep = actionKind === 'clipboard_write' || actionKind === 'clipboard_read'
  const isCallWorkflowStep = actionKind === 'call_workflow'
  const isScreenshotStep = actionKind === 'screenshot'
  const isExtractStep = actionKind === 'extract'
  const isBoundStep = Object.keys(step.entity_binding || {}).length > 0
  // The patch gate refuses a run condition on a confirmation, hand-over or marker, and a popup decision.
  const canHaveCondition = !isMarkerStep && !isAgentSpanStep && actionKind !== 'handover' && actionKind !== 'outcome_fork'
    && actionKind !== 'for_each' && !isCheckStep
  const showSelectorAndAnchorTools =
    !hideSelectorTools &&
    actionHasSelectors && !isScrollStep && !isNavigateStep && !isMarkerStep && !(isCheckStep && URL_CHECK_KINDS.has(checkKind))
  const frameChain = frameChainFromStep(step)
  const assertionsInvalid = !hideSelectorTools && canEdit('validation') && hasInvalidAssertions(assertions)

  const onSubmit = methods.handleSubmit(async (values) => {
    // Nothing edited: no write. A save would send each shown default (a null stored field, a bare action kind) as a
    // change and revoke the approval for nothing (WF-5). The backend refuses such a no-op too.
    if (!methods.formState.isDirty) {
      toast.success('Nothing changed')
      return
    }
    try {
      await persistStepValues(values, { silentToast: false })
    } catch (e) {
      // persistStepValues surfaces its own refusals; anything else (a bug) must not leave Save doing nothing.
      if (e instanceof TypeError) toast.error('This step could not be saved. Please try again.')
    }
  })

  return (
    <FormProvider {...methods}>
      <DirtySync stepIndex={patchIndex} />
      <form onSubmit={onSubmit} className="space-y-7">
          <div className="grid gap-2">
            <Label htmlFor="intent" className="flex items-center gap-1.5 text-sm font-medium">
              Description
              <InfoHint {...editorHelp.actionStep} size="md" side="bottom" align="start" />
            </Label>
            <Input
              id="intent"
              type="text"
              disabled={!canEdit('intent')}
              className="h-[46px] rounded-[10px] text-[15px]"
              {...methods.register('intent')}
            />
            {step.intent && step.intent.trim() !== methods.getValues('intent').trim() ? (
              <details className="text-muted-foreground text-xs">
                <summary>Technical details</summary>
                <p className="font-mono">Machine intent: {step.intent}</p>
              </details>
            ) : null}
          </div>
          {isCheckStep ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor="check_kind">Check type</Label>
                <select
                  id="check_kind"
                  className={fieldSelectClass}
                  {...methods.register('check_kind')}
                >
                  <option value="url">URL contains pattern</option>
                  <option value="url_exact">URL must be (exact)</option>
                  <option value="url_must_be">URL must be (exact match)</option>
                  <option value="snapshot">Snapshot similarity (≥ threshold)</option>
                  <option value="selector">Element present</option>
                  <option value="text">Text appears on page</option>
                </select>
              </div>
              {URL_CHECK_KINDS.has(checkKind) && (
                <div className="grid gap-2">
                  <Label htmlFor="check_pattern">
                    {EXACT_URL_CHECK_KINDS.has(checkKind) ? 'Expected URL' : 'URL pattern (substring)'}
                  </Label>
                  <Input
                    id="check_pattern"
                    type="text"
                    placeholder={EXACT_URL_CHECK_KINDS.has(checkKind) ? 'https://example.com/dashboard' : 'e.g., /dashboard'}
                    {...methods.register('check_pattern')}
                  />
                </div>
              )}
              {checkKind === 'snapshot' && (
                <div className="grid gap-2">
                  <Label htmlFor="check_threshold" className="flex items-center gap-1.5">
                    Similarity threshold (0.0 - 1.0)
                    <InfoHint {...editorHelp.matchThreshold} side="top" align="start" />
                  </Label>
                  <Input
                    id="check_threshold"
                    type="number"
                    step="0.05"
                    min="0"
                    max="1"
                    defaultValue="0.9"
                    {...methods.register('check_threshold')}
                  />
                  <p className="text-muted-foreground text-xs">Default: 0.9 (90% match)</p>
                </div>
              )}
              {checkKind === 'selector' && (
                <div className="grid gap-2">
                  <Label htmlFor="check_selector">CSS selector</Label>
                  <Input
                    id="check_selector"
                    type="text"
                    placeholder="e.g., .success-message"
                    {...methods.register('check_selector')}
                  />
                </div>
              )}
              {checkKind === 'text' && (
                <div className="grid gap-2">
                  <Label htmlFor="check_text">Expected text</Label>
                  <Input
                    id="check_text"
                    type="text"
                    placeholder="e.g., Success"
                    {...methods.register('check_text')}
                  />
                </div>
              )}
            </>
          ) : null}
          {isNavigateStep ? (
            <div className="grid gap-2">
              <Label htmlFor="url" className="text-sm font-medium">Page address</Label>
              <Input
                id="url"
                type="url"
                placeholder="https://example.com"
                disabled={!canEdit('url')}
                className="h-[46px] rounded-[10px] text-[15px]"
                {...methods.register('url')}
              />
              {methods.formState.errors.url ? (
                <p className="text-destructive text-xs">{methods.formState.errors.url.message}</p>
              ) : null}
            </div>
          ) : null}
          {isScrollStep ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor="scroll_mode">Scroll mode</Label>
                <select id="scroll_mode" className={fieldSelectClass} {...methods.register('scroll_mode')}>
                  <option value="scroll_only">Scroll only</option>
                  <option value="scroll_to_locate">Scroll to locate</option>
                </select>
              </div>
              {scrollMode === 'scroll_to_locate' ? (
                <div className="grid gap-2">
                  <Label htmlFor="scroll_selector">Target selector</Label>
                  <Input
                    id="scroll_selector"
                    type="text"
                    placeholder="text=Load more"
                    {...methods.register('scroll_selector')}
                  />
                </div>
              ) : (
                <div className="grid gap-2">
                  <Label htmlFor="scroll_amount">Scroll amount</Label>
                  <Input
                    id="scroll_amount"
                    type="number"
                    inputMode="numeric"
                    placeholder="150"
                    {...methods.register('scroll_amount')}
                  />
                  <p className="text-muted-foreground text-xs">Use a signed number. Positive scrolls down; negative scrolls up.</p>
                </div>
              )}
            </>
          ) : null}
          {isMarkerStep ? (
            <div className="grid gap-2">
              <Label>Recorded marker</Label>
              <pre className="border-border/60 bg-muted/20 max-h-40 overflow-auto rounded-md border p-2 font-mono text-[11px] leading-5 text-muted-foreground">
                {JSON.stringify(step.action_payload || {}, null, 2)}
              </pre>
            </div>
          ) : null}
          {!isMarkerStep && actionHasValue ? (
            <div className="grid gap-2">
              <Label htmlFor="value" className="text-sm font-medium">{actionValueLabel(step)}</Label>
              <Input
                id="value"
                type={isWaitStep ? 'number' : 'text'}
                inputMode={isWaitStep ? 'numeric' : undefined}
                disabled={!canEdit('value')}
                placeholder={isWaitStep ? '1000' : isScreenshotStep ? '' : undefined}
                className="h-[46px] rounded-[10px] text-[15px]"
                {...methods.register('value')}
              />
              {methods.formState.errors.value ? (
                <p className="text-destructive text-xs">{methods.formState.errors.value.message}</p>
              ) : null}
              {isClipboardStep ? (
                <p className="text-muted-foreground text-xs">
                  {actionKind === 'clipboard_read'
                    ? 'Later steps use the text as {{name}}. It is kept for this run only and is not reported back to whoever ran it. Needs a secure (https) page.'
                    : 'You can use {{input_name}} in the text. The text stays on this computer\'s clipboard until something else replaces it, so avoid secrets. Needs a secure (https) page.'}
                </p>
              ) : null}
            </div>
          ) : null}
          {isCallWorkflowStep ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor="call_inputs_text">What to hand over (one per line)</Label>
                <Textarea
                  id="call_inputs_text"
                  className={cn(fieldTextareaClass, 'min-h-16 w-full font-mono text-xs')}
                  placeholder={'order_id = {{id}}'}
                  {...methods.register('call_inputs_text')}
                />
                <p className="text-muted-foreground text-xs">
                  <code>input_that_workflow_takes = your value</code>. It sees only these, none of this workflow's other values.
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="call_outputs_text">What to bring back (one per line)</Label>
                <Textarea
                  id="call_outputs_text"
                  className={cn(fieldTextareaClass, 'min-h-16 w-full font-mono text-xs')}
                  placeholder={'total = order_total'}
                  {...methods.register('call_outputs_text')}
                />
                <p className="text-muted-foreground text-xs">
                  <code>result_that_workflow_reads = your_name</code>. Later steps use it as {'{{your_name}}'}. The workflow you call must be built first
                  (a version is pinned when you build). It cannot contain an agent step, a hand-over or a popup decision.
                </p>
              </div>
            </>
          ) : null}
          {isAgentSpanStep ? (
            <>
              <div className="grid gap-2">
                <Label>What the agent may do</Label>
                <div className="flex flex-wrap gap-4 text-sm">
                  {SPAN_ACTION_KINDS.map(({ kind, label }) => (
                    <label key={kind} className="flex items-center gap-2">
                      <input type="checkbox" value={kind} {...methods.register('agent_span_allowed')} />
                      {label}
                    </label>
                  ))}
                </div>
                {methods.formState.errors.agent_span_allowed ? (
                  <p className="text-destructive text-xs">{methods.formState.errors.agent_span_allowed.message}</p>
                ) : null}
                <p className="text-muted-foreground text-xs">
                  The AI agent works like a person at the browser: it sees the page, the steps already done and the steps still to come, and does
                  one thing at a time. It can read the page and say it is finished at any time. It can go to any address, so only use this step
                  where you trust the agent with the signed-in browser. Before it presses a button that sends, pays, deletes or publishes, it must
                  ask the person using the workflow. Runs that use this step need an agent, so they cannot be scheduled.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="agent_span_until_type">The goal is reached when (optional)</Label>
                  <select id="agent_span_until_type" className={fieldSelectClass} {...methods.register('agent_span_until_type')}>
                    <option value="none">The agent says it is done</option>
                    <option value="text_present">This text shows on the page</option>
                    <option value="text_absent">This text is gone</option>
                    <option value="url_pattern">The address matches</option>
                    <option value="url_changed">The address changes</option>
                    <option value="state_changed">The page visibly changes</option>
                  </select>
                </div>
                {spanUntilType !== 'none' && spanUntilType !== 'url_changed' && spanUntilType !== 'state_changed' ? (
                  <div className="grid gap-2">
                    <Label htmlFor="agent_span_until_target">Text or address pattern</Label>
                    <Input id="agent_span_until_target" type="text" placeholder="e.g., Invoice {{invoice_number}}" {...methods.register('agent_span_until_target')} />
                    {methods.formState.errors.agent_span_until_target ? (
                      <p className="text-destructive text-xs">{methods.formState.errors.agent_span_until_target.message}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="agent_span_actions">Most actions</Label>
                  <Input id="agent_span_actions" type="number" min={1} max={100} {...methods.register('agent_span_actions')} />
                  {methods.formState.errors.agent_span_actions ? (
                    <p className="text-destructive text-xs">{methods.formState.errors.agent_span_actions.message}</p>
                  ) : null}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="agent_span_seconds">Give up after (seconds)</Label>
                  <Input id="agent_span_seconds" type="number" min={10} max={1800} {...methods.register('agent_span_seconds')} />
                  {methods.formState.errors.agent_span_seconds ? (
                    <p className="text-destructive text-xs">{methods.formState.errors.agent_span_seconds.message}</p>
                  ) : null}
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="agent_span_answer_preset">Answer to report back (optional)</Label>
                <select
                  id="agent_span_answer_preset"
                  className={fieldSelectClass}
                  {...methods.register('agent_span_answer_preset', {
                    onChange: (e) => {
                      const key = e.target.value as keyof typeof SPAN_ANSWER_PRESETS | 'custom'
                      if (key === 'custom') return
                      methods.setValue(
                        'agent_span_answer_json',
                        key === 'none' ? '' : JSON.stringify(SPAN_ANSWER_PRESETS[key], null, 2),
                        { shouldDirty: true },
                      )
                    },
                  })}
                >
                  <option value="none">No answer needed</option>
                  <option value="confirm">A person says yes first (a no ends the run)</option>
                  <option value="yes_no">Yes or no, with a reason</option>
                  <option value="text">A piece of text</option>
                  <option value="choice">One choice from a list</option>
                  <option value="custom">Custom (edit the JSON below)</option>
                </select>
                <p className="text-muted-foreground text-xs">
                  An answer is how this step passes something to later steps, for example a number it read or a yes/no that decides which
                  step runs. Untick every action above to make this a plain question.
                </p>
              </div>
              {spanAnswerPreset !== 'none' ? (
                <>
                  <div className="grid gap-2">
                    <Label htmlFor="agent_span_answer_json">Expected answer (JSON)</Label>
                    <Textarea id="agent_span_answer_json" rows={6} className="font-mono text-xs" {...methods.register('agent_span_answer_json')} />
                    {methods.formState.errors.agent_span_answer_json ? (
                      <p className="text-destructive text-xs">{methods.formState.errors.agent_span_answer_json.message}</p>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-2">
                      <Label htmlFor="agent_span_output_name">Name later steps use</Label>
                      <Input id="agent_span_output_name" type="text" placeholder="e.g., verdict" {...methods.register('agent_span_output_name')} />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="agent_span_attach">Files to show (optional)</Label>
                      <Input id="agent_span_attach" type="text" placeholder="e.g., downloaded_file" {...methods.register('agent_span_attach')} />
                    </div>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="agent_span_on_failure">If a usable answer never arrives</Label>
                    <select id="agent_span_on_failure" className={fieldSelectClass} {...methods.register('agent_span_on_failure')}>
                      <option value="abort">Stop the run</option>
                      <option value="use_default">Use a default value</option>
                      <option value="continue">Carry on with an empty answer</option>
                    </select>
                  </div>
                  {spanOnFailure === 'use_default' ? (
                    <div className="grid gap-2">
                      <Label htmlFor="agent_span_default_value">Default value</Label>
                      <Input
                        id="agent_span_default_value"
                        type="text"
                        placeholder='e.g., {"answer":"no","why":"no answer received"} or a plain value'
                        {...methods.register('agent_span_default_value')}
                      />
                      {methods.formState.errors.agent_span_default_value ? (
                        <p className="text-destructive text-xs">{methods.formState.errors.agent_span_default_value.message}</p>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {isWaitUntilStep ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor="wait_until_kind">Wait until</Label>
                <select id="wait_until_kind" className={fieldSelectClass} {...methods.register('wait_until_kind')}>
                  <option value="element_visible">An element shows up (CSS selector below)</option>
                  <option value="element_hidden">An element goes away (CSS selector below)</option>
                  <option value="text_visible">Some text shows up (text below)</option>
                  <option value="url_contains">The address contains (text below)</option>
                  <option value="load_state">The page finishes loading (load, domcontentloaded or networkidle below)</option>
                </select>
                <p className="text-muted-foreground text-xs">
                  You can use {'{{input_name}}'} in the text below. For events only, up to 2 minutes. To wait for a download, use the download step.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="wait_until_timeout_s">Give up after (seconds)</Label>
                  <Input id="wait_until_timeout_s" type="number" min={1} max={120} {...methods.register('wait_until_timeout_s')} />
                  {methods.formState.errors.wait_until_timeout_s ? (
                    <p className="text-destructive text-xs">{methods.formState.errors.wait_until_timeout_s.message}</p>
                  ) : null}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="wait_until_on_timeout">If it never happens</Label>
                  <select id="wait_until_on_timeout" className={fieldSelectClass} {...methods.register('wait_until_on_timeout')}>
                    <option value="fail">Stop the run</option>
                    <option value="continue">Carry on</option>
                  </select>
                </div>
              </div>
            </>
          ) : null}

          {isExtractStep && step.extract?.shape === 'rows' ? (
            <p className="text-muted-foreground text-xs">
              This step reads every row of a table or list (up to {step.extract.max_rows ?? 50}) and returns them as a table.
            </p>
          ) : isExtractStep ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor="extract_source">What to read</Label>
                <select id="extract_source" className={fieldSelectClass} {...methods.register('extract_source')}>
                  <option value="text">The text shown on the page</option>
                  <option value="value">The value in a field</option>
                  <option value="attribute">An attribute of the element (for example a link address)</option>
                </select>
              </div>
              {extractSource === 'attribute' ? (
                <div className="grid gap-2">
                  <Label htmlFor="extract_attribute">Attribute name</Label>
                  <Input id="extract_attribute" type="text" placeholder="e.g., href" {...methods.register('extract_attribute')} />
                </div>
              ) : null}
              <div className="grid gap-2">
                <Label htmlFor="extract_pattern">Keep only this part (optional)</Label>
                <Input id="extract_pattern" type="text" placeholder="e.g., #([A-Z]-\d+)" {...methods.register('extract_pattern')} />
                <p className="text-muted-foreground text-xs">
                  A pattern. The first bracketed part is kept, or the whole match when there are no brackets. The run fails clearly if nothing matches.
                </p>
              </div>
            </>
          ) : null}
          {canHaveCondition ? (
            <div className="grid gap-2">
              <Label htmlFor="run_if_input" className="text-sm font-medium">Run this step only when (optional)</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="run_if_input" type="text" placeholder="input name" className="w-40" {...methods.register('run_if_input')} />
                <select aria-label="Condition" className={fieldSelectClass} {...methods.register('run_if_op')}>
                  <option value="not_empty">has a value</option>
                  <option value="equals">equals</option>
                  <option value="not_equals">does not equal</option>
                </select>
                {runIfOp === 'equals' || runIfOp === 'not_equals' ? (
                  <Input aria-label="Compared value" type="text" placeholder="value" className="w-40" {...methods.register('run_if_value')} />
                ) : null}
              </div>
              <p className="text-muted-foreground text-xs">
                Looks only at what the person running it supplied, never at the page. Leave the input name empty to always run.
              </p>
            </div>
          ) : null}
          {actionKind === 'click' && canHaveCondition && !step.safety?.destructive ? (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" {...methods.register('may_be_missing')} />
              <span>
                This step may not always show up
                <span className="text-muted-foreground block text-xs">If it isn’t there, the run goes on only when the next step is on the page.</span>
              </span>
            </label>
          ) : null}
          {isBoundStep && canHaveCondition ? (
            <div className="grid gap-2">
              <Label htmlFor="on_missing">If the item isn’t on the page</Label>
              <select id="on_missing" className={fieldSelectClass} {...methods.register('on_missing')}>
                <option value="">Stop with an error</option>
                <option value="skip">Skip this step and carry on</option>
                <option value="ask">Ask a person (needs a visible browser)</option>
              </select>
              <p className="text-muted-foreground text-xs">
                Only used when the list is on the page and the item clearly isn’t in it. It never acts on a different row.
              </p>
            </div>
          ) : null}

      {!hideSelectorTools && !isAgentSpanStep && canEdit('validation') ? (
        <StepValidationPanel
          step={step}
          assertions={assertions}
          onChange={(next) => methods.setValue('assertions', next, { shouldDirty: true })}
        />
      ) : null}

      {!isMarkerStep ? (
      <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <CollapsibleTrigger asChild>
          <button type="button" className="flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-300">
            Advanced
            <ChevronRight className={cn('size-3.5 transition-transform', advancedOpen && 'rotate-90')} aria-hidden />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-2 pt-3">
      {canSetConsequence(step) ? (
        <div className="grid gap-1">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" disabled={!canEdit('consequence')} {...methods.register('cannot_undo')} />
            This step can&apos;t be undone
          </label>
          <p className="text-muted-foreground text-xs">
            Tick this if running the step again would send, pay, save, delete or change something real. Such a step needs a
            check that it worked.
          </p>
        </div>
      ) : null}
      {bbox ? (
        <p className="text-muted-foreground text-xs" title={bbox.title}>
          bbox {bbox.label}
        </p>
      ) : null}
      {actionHasSelectors && !hideSelectorTools ? (
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="selector_0">Selectors</Label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canEdit('selectors')}
              onClick={() => methods.setValue('selectors', [...selectors, ''], { shouldDirty: true })}
            >
              Add selector
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            Top selector is primary. Selectors below are fallbacks.
          </p>
          <div className="space-y-2">
            {selectors.map((_, index) => (
              <div key={`selector-${index}`} className="flex items-center gap-2">
                <Input
                  id={`selector_${index}`}
                  type="text"
                  placeholder={index === 0 ? 'Primary selector' : `Fallback selector ${index}`}
                  disabled={!canEdit('selectors')}
                  {...methods.register(`selectors.${index}` as const)}
                />
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive h-7 w-7"
                  disabled={!canEdit('selectors') || selectors.length <= 1}
                  onClick={() =>
                    methods.setValue(
                      'selectors',
                      selectors.filter((_, i) => i !== index),
                      { shouldDirty: true },
                    )
                  }
                  aria-label={`Remove selector ${index + 1}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {showSelectorAndAnchorTools ? (
      <>
      <Card className={cn('gap-2 py-3', PANEL_CARD_CLASS)}>
        <CardHeader className="p-2.5 pb-1">
          <CardTitle className="text-base font-semibold">Selector channels</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 p-2.5 pt-0">
          <div className="grid gap-1.5">
            <Label htmlFor="css">CSS</Label>
            <Input id="css" disabled={!canEdit('selectors')} {...methods.register('css')} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="aria">ARIA</Label>
            <Input
              id="aria"
              disabled={!canEdit('selectors')}
              {...methods.register('aria')}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="text_based">Text-based</Label>
            <Input
              id="text_based"
              disabled={!canEdit('selectors')}
              {...methods.register('text_based')}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="xpath">XPath</Label>
            <Input
              id="xpath"
              disabled={!canEdit('selectors')}
              {...methods.register('xpath')}
            />
          </div>
        </CardContent>
      </Card>

      {frameChain.length > 0 ? (
        <Card className={cn('gap-2 py-3', PANEL_CARD_CLASS)}>
          <CardHeader className="p-2.5 pb-1">
            <CardTitle className="text-base font-semibold">Frame context</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 p-2.5 pt-0">
            {frameChain.map((frame, index) => (
              <div key={`frame-${index}`} className="border-border/60 bg-muted/20 rounded-md border p-2">
                <p className="truncate font-mono text-[11px]">{String(frame.selector || '')}</p>
                {Array.isArray(frame.fallback_selectors) && frame.fallback_selectors.length > 0 ? (
                  <p className="text-muted-foreground mt-1 truncate font-mono text-[11px]">
                    {frame.fallback_selectors.map((item) => String(item)).join(' | ')}
                  </p>
                ) : null}
                {frame.url_pattern ? (
                  <p className="text-muted-foreground mt-1 truncate font-mono text-[11px]">
                    {String(frame.url_pattern)}
                  </p>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card className={cn('gap-2 py-3', PANEL_CARD_CLASS)}>
        <CardHeader className="p-2.5 pb-1">
          <CardTitle className="text-base font-semibold">Anchors</CardTitle>
          <CardDescription className="text-xs">Use format `relation:element`; above/below describes the target relative to that anchor.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5 p-2.5 pt-0">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="anchor_0">Anchors</Label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canEdit('anchors')}
              onClick={() => methods.setValue('anchors', [...anchors, ''], { shouldDirty: true })}
            >
              Add anchor
            </Button>
          </div>
          <div className="space-y-1.5">
            {anchors.map((_, index) => (
              <div key={`anchor-${index}`} className="flex items-center gap-1.5">
                <Input
                  id={`anchor_${index}`}
                  type="text"
                  placeholder={index === 0 ? 'near:Sign in' : `Anchor ${index + 1}`}
                  disabled={!canEdit('anchors')}
                  {...methods.register(`anchors.${index}` as const)}
                />
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive h-7 w-7"
                  disabled={!canEdit('anchors') || anchors.length <= 1}
                  onClick={() =>
                    methods.setValue(
                      'anchors',
                      anchors.filter((_, i) => i !== index),
                      { shouldDirty: true },
                    )
                  }
                  aria-label={`Remove anchor ${index + 1}`}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      </>
      ) : null}

      <ElementFingerprintCard fingerprint={step.fingerprint} />
        </CollapsibleContent>
      </Collapsible>
      ) : null}

      {!hideSubmitButton ? (
        <>
          <Separator />
          <div className="flex items-center justify-end gap-2.5">
            {assertionsInvalid ? (
              <p className="text-destructive text-xs">Fill in the missing checks above before saving.</p>
            ) : null}
            <Button type="submit" size="default" disabled={methods.formState.isSubmitting || isMarkerStep || assertionsInvalid}>
              {methods.formState.isSubmitting ? 'Saving…' : 'Save step'}
            </Button>
          </div>
        </>
      ) : null}
      {methods.formState.errors.root ? (
        <p className="text-destructive text-sm">{(methods.formState.errors.root as { message?: string }).message}</p>
      ) : null}
        </form>
      </FormProvider>
  )
}))
