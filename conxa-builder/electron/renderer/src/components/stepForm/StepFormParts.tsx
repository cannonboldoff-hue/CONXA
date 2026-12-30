import { useEffect } from 'react'
import { useFormState } from 'react-hook-form'
import type { StepEditorDTO } from '../../types/workflow'
import { useEditorStore } from '../../store/editorStore'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { editorHelp } from '@/lib/editorHelp'
import { cn } from '@/lib/utils'
import { AssertionEditorRows, describeWaitFor, type AssertionDraft } from '@/components/validation/AssertionEditor'

// Same gradient-fill + ring depth treatment as PanelChrome (components/ui/panel-chrome.tsx),
// layered onto Card's className rather than swapping the component itself — Card's
// data-size-scaled CardHeader/CardContent padding relies on the group/card + data-[size] wiring
// that a plain PanelChrome div wrapper doesn't provide.
export const PANEL_CARD_CLASS =
  'bg-[linear-gradient(180deg,rgba(17,24,39,0.85),rgba(7,10,16,0.92))] ring-white/10'

export function DirtySync({ stepIndex }: { stepIndex: number }) {
  const { isDirty } = useFormState()
  const markDirty = useEditorStore((s) => s.markStepDirty)
  const clearDirty = useEditorStore((s) => s.clearStepDirty)
  useEffect(() => {
    if (isDirty) markDirty(stepIndex)
    else clearDirty(stepIndex)
  }, [isDirty, stepIndex, markDirty, clearDirty])
  return null
}

type StepValidationPanelProps = {
  step: StepEditorDTO
  assertions: AssertionDraft[]
  onChange: (next: AssertionDraft[]) => void
}

/** Shows what confirms this step actually worked, and lets a human edit that check by hand
 *  (`docs/TRD.md` §10.5 VERIFY). Edits live in the same form state as the rest of the step —
 *  one "Save step" action saves both, instead of a second independent save control. */
export function StepValidationPanel({ step, assertions, onChange }: StepValidationPanelProps) {
  return (
    <Card className={cn('gap-2 py-3', PANEL_CARD_CLASS)}>
      <CardHeader className="p-2.5 pb-1">
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          Validation
          <InfoHint {...editorHelp.toolValidation} size="md" side="bottom" align="start" />
        </CardTitle>
        <CardDescription className="text-xs">{describeWaitFor(step.validation.wait_for || {})}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 p-2.5 pt-0">
        <AssertionEditorRows assertions={assertions} onChange={onChange} />
      </CardContent>
    </Card>
  )
}
