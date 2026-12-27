import { useId } from 'react'
import { Input } from '@/components/ui/input'
import type { Often, PopupField } from '@/api/myWorkflowsApi'

/** The popup's own text boxes. What is typed here is typed into the page when a button is picked. */
export function PopupFields({ fields, values, onChange }: {
  fields?: PopupField[]
  values: Record<string, string>
  onChange: (values: Record<string, string>) => void
}) {
  if (!fields?.length) return null
  return (
    <div className="space-y-2">
      {fields.map((f) => (
        <label key={f.label} className="block space-y-1 text-sm text-[var(--text-secondary)]">
          <span>{f.label}</span>
          <Input value={values[f.label] ?? ''} onChange={(e) => onChange({ ...values, [f.label]: e.target.value })} />
        </label>
      ))}
    </div>
  )
}

const OFTEN: { id: Often; label: string; detail: string }[] = [
  { id: 'once', label: 'Just once', detail: 'Ask again if it shows up.' },
  { id: 'sometimes', label: 'Sometimes', detail: 'Same answer whenever it shows up.' },
  { id: 'always', label: 'Every time', detail: 'Wait a few seconds for it, then go on.' },
]

/** How often this popup's answer applies later. Asked beside the answer, so one press settles both. */
export function OftenPicker({ value, onChange }: { value: Often; onChange: (value: Often) => void }) {
  const name = useId()
  return (
    <fieldset className="mt-2 text-xs text-[var(--text-secondary)]">
      <legend className="mb-1">Next time this shows up</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {OFTEN.map((o) => (
          <label key={o.id} className="flex cursor-pointer items-start gap-1.5">
            <input type="radio" name={name} className="mt-0.5 accent-white" checked={value === o.id} onChange={() => onChange(o.id)} />
            <span><span className="block text-[var(--text-primary)]">{o.label}</span><span className="block text-[var(--text-meta)]">{o.detail}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export const REMEMBER_NOTE = 'Unless you pick “Just once”, your answer and anything you type here go to your admin, who can give it to everyone. An answer that deletes or pays for something is never remembered.'
export const SENT_NOTE = 'Your answer was sent to your admin. If they approve it, everyone gets it.'
