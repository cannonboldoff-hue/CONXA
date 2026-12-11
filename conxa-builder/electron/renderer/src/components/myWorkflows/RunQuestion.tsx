import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { PopupField, RunAsk } from '@/api/myWorkflowsApi'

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

export const REMEMBER_NOTE = 'Conxa remembers your answer, and sends it with anything you type here to your admin, who can give it to everyone. It never remembers an answer that deletes or pays for something.'
export const SENT_NOTE = 'Your popup answer was sent to your admin. If they approve it, everyone gets it.'

/** A popup nobody may answer for the person. The page stays open while they decide.
 * Every choice is an outline button: a coloured one would read as a pre-selected answer. */
export function RunQuestion({ ask, disabled, onChoose, onStop }: {
  ask: RunAsk
  disabled: boolean
  onChoose: (id: string, fills?: Record<string, string>) => void
  onStop?: () => void
}) {
  const [fills, setFills] = useState<Record<string, string>>({})
  return (
    <div role="alert" className="space-y-2 rounded-[8px] border border-amber-500/30 bg-amber-500/10 p-3">
      <p className="text-sm font-medium text-[#e8e6e3]">{ask.title || 'The website is asking something'}</p>
      {ask.message && <p className="whitespace-pre-wrap text-sm text-[#a3a3a3]">{ask.message}</p>}
      <PopupFields fields={ask.fields} values={fills} onChange={setFills} />
      <div className="flex flex-wrap gap-2">
        {ask.choices.map((c) => (
          <Button
            key={c.id}
            type="button"
            size="sm"
            variant={c.role === 'consequential' ? 'destructive' : 'outline'}
            disabled={disabled}
            onClick={() => onChoose(c.id, ask.fields?.length ? fills : undefined)}
          >
            {c.label}
            {c.role === 'consequential' && ' (changes or removes data)'}
          </Button>
        ))}
        {onStop && (
          <Button type="button" size="sm" variant="ghost" onClick={onStop}>
            Stop this run
          </Button>
        )}
      </div>
      {ask.signature && <p className="text-xs text-[#a3a3a3]">{REMEMBER_NOTE}</p>}
    </div>
  )
}
