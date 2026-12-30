import { useState } from 'react'
import { Input } from '@/components/ui/input'
import type { MyWorkflow } from '@/api/myWorkflowsApi'

/** The input fields of a workflow. Passwords stay hidden. Values are the caller's, never saved here. */
export function WorkflowForm({ workflow, values, onChange }: {
  workflow: MyWorkflow
  values: Record<string, string>
  onChange: (next: Record<string, string>) => void
}) {
  const [shown, setShown] = useState<string[]>([])
  return (
    <>
      {workflow.inputs.map((i) => (
        <label key={i.name} className="block space-y-1 text-sm text-[#a3a3a3]">
          <span>
            {i.label || i.name.replace(/_/g, ' ')}
            {i.optional && ' (optional)'}
          </span>
          {/* The same list the test form offers, never a blank box for a fixed set of choices (T-UX-22). */}
          {i.enum?.length ? (
            <select className="h-9 w-full rounded-md border border-white/10 bg-transparent px-2 text-[#ececec]"
              value={values[i.name] ?? ''} onChange={(e) => onChange({ ...values, [i.name]: e.target.value })}>
              <option value="">Choose…</option>
              {i.enum.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : (
            <span className="flex items-center gap-2">
              <Input
                type={i.sensitive && !shown.includes(i.name) ? 'password' : 'text'}
                value={values[i.name] ?? ''}
                onChange={(e) => onChange({ ...values, [i.name]: e.target.value })}
              />
              {i.sensitive && (
                <button type="button" className="text-xs underline"
                  onClick={() => setShown(shown.includes(i.name) ? shown.filter((n) => n !== i.name) : [...shown, i.name])}>
                  {shown.includes(i.name) ? 'Hide' : 'Show'}
                </button>
              )}
            </span>
          )}
        </label>
      ))}
    </>
  )
}
