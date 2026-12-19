import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { errorMessage, leftOutSteps, restoreLeftOutStep } from '@/api/workflowApi'
import type { WorkflowStepMutationResponse } from '@/types/workflow'

/** Actions the build left out of this workflow, each with a "Put back" button (EZ-16). Shows nothing when there are none. */
export function LeftOutStepsBar({
  skillId,
  onRestored,
}: {
  skillId: string
  onRestored: (result: WorkflowStepMutationResponse) => void
}) {
  const qc = useQueryClient()
  const key = ['left-out-steps', skillId]
  const q = useQuery({ queryKey: key, queryFn: () => leftOutSteps(skillId), retry: false })
  const steps = q.data?.steps ?? []
  if (steps.length === 0) return null

  const put = (stepKey: string) => {
    restoreLeftOutStep(skillId, stepKey)
      .then((r) => {
        onRestored(r)
        toast.success('Step put back')
      })
      .catch((err: Error) => toast.error(errorMessage(err, 'Could not put the step back')))
      .finally(() => void qc.invalidateQueries({ queryKey: key }))
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-white/8 px-4 py-2 text-sm">
      <span className="text-muted-foreground">
        {steps.length === 1 ? 'The build left out one step.' : `The build left out ${steps.length} steps.`}
      </span>
      {steps.map((s) => (
        <Button key={s.step_key} type="button" size="sm" variant="outline" onClick={() => put(s.step_key)}>
          Put back: {s.title}
        </Button>
      ))}
    </div>
  )
}
