import type { SuggestionItem } from '../types/workflow'
import { useEditorStore } from '../store/editorStore'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { AlertCircle, Info } from 'lucide-react'

function severityIcon(sev: SuggestionItem['severity']) {
  switch (sev) {
    case 'error':
      return <AlertCircle className="text-destructive size-3.5 shrink-0" aria-hidden />
    case 'warn':
      return <AlertCircle className="text-status-warn size-3.5 shrink-0" aria-hidden />
    default:
      return <Info className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
  }
}

/** Badge variant per severity — reuses the shared destructive/warning variants
 * (components/ui/badge.tsx) instead of hand-rolled colors. */
function severityBadgeVariant(sev: SuggestionItem['severity']): 'destructive' | 'warning' | 'outline' {
  if (sev === 'error') return 'destructive'
  if (sev === 'warn') return 'warning'
  return 'outline'
}

function SuggestionsList({ suggestions, className }: { suggestions: SuggestionItem[]; className?: string }) {
  const setSel = useEditorStore((s) => s.setSelectedStepIndex)

  return (
    <ul className={cn('space-y-2', className)} role="list">
      {suggestions.length === 0 ? (
        <li className="rounded-lg border border-white/8 bg-black/20 p-3 text-sm text-zinc-500">
          No issues for this view.
        </li>
      ) : (
        suggestions.map((s, i) => (
          <li
            key={`${s.step_index}-${s.code}-${i}`}
            className={cn(
              'space-y-1.5 rounded-lg border border-white/8 bg-black/20 p-3',
              s.severity === 'error' && 'border-destructive/30 bg-destructive/5',
            )}
          >
            <div className="flex flex-wrap items-center gap-2">
              {severityIcon(s.severity)}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-fit min-w-0 flex-1 justify-start gap-1 px-2 font-normal text-zinc-100 hover:bg-white/5 hover:text-white"
                    onClick={() => setSel(s.step_index)}
                  >
                    <span className="text-xs font-medium">Step {s.step_index + 1}</span>
                    <span className="min-w-0 break-all font-mono text-xs">{s.code}</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Jump to this step</TooltipContent>
              </Tooltip>
            </div>
            <p className="pl-0.5 text-sm leading-relaxed text-zinc-400">{s.message}</p>
            <div className="pl-0.5">
              <Badge variant={severityBadgeVariant(s.severity)} className="text-[0.65rem] font-normal">
                {s.severity}
              </Badge>
            </div>
          </li>
        ))
      )}
    </ul>
  )
}

export function SuggestionsInlinePanel({ suggestions }: { suggestions: SuggestionItem[] }) {
  return <SuggestionsList suggestions={suggestions} />
}
