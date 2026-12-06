import { Input } from '@/components/ui/input'
import type { MyWorkflow } from '@/api/myWorkflowsApi'

/** The input fields of a workflow. Passwords stay hidden. Values are the caller's, never saved here. */
export function WorkflowForm({ workflow, values, onChange }: {
  workflow: MyWorkflow
  values: Record<string, string>
  onChange: (next: Record<string, string>) => void
}) {
  return (
    <>
      {workflow.inputs.map((i) => (
        <label key={i.name} className="block space-y-1 text-sm text-[#a3a3a3]">
          <span>
            {i.label || i.name.replace(/_/g, ' ')}
            {i.optional && ' (optional)'}
          </span>
          <Input
            type={i.sensitive ? 'password' : 'text'}
            value={values[i.name] ?? ''}
            onChange={(e) => onChange({ ...values, [i.name]: e.target.value })}
          />
        </label>
      ))}
    </>
  )
}

/** True while a required field is empty. */
export const missingInputs = (w: MyWorkflow, values: Record<string, string>) =>
  w.inputs.some((i) => !i.optional && !values[i.name]?.trim())
