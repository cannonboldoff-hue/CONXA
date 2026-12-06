import { Button } from '@/components/ui/button'
import type { RunAsk } from '@/api/myWorkflowsApi'

/** A popup nobody may answer for the person. The page stays open while they decide.
 * Every choice is an outline button: a coloured one would read as a pre-selected answer. */
export function RunQuestion({ ask, disabled, onChoose, onStop }: {
  ask: RunAsk
  disabled: boolean
  onChoose: (id: string) => void
  onStop?: () => void
}) {
  return (
    <div role="alert" className="space-y-2 rounded-[8px] border border-amber-500/30 bg-amber-500/10 p-3">
      <p className="text-sm font-medium text-[#e8e6e3]">{ask.title || 'The website is asking something'}</p>
      {ask.message && <p className="whitespace-pre-wrap text-sm text-[#a3a3a3]">{ask.message}</p>}
      <div className="flex flex-wrap gap-2">
        {ask.choices.map((c) => (
          <Button
            key={c.id}
            type="button"
            size="sm"
            variant={c.role === 'consequential' ? 'destructive' : 'outline'}
            disabled={disabled}
            onClick={() => onChoose(c.id)}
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
    </div>
  )
}
