import { AlertCircle, CheckCircle2, Circle, XCircle } from 'lucide-react'
import { toneStyle, type Tone } from '@/lib/tone'
import { cn } from '@/lib/utils'

export type Word = 'healthy' | 'slipping' | 'failing' | 'needs_you' | 'all_good' | 'trouble' | 'no_runs'

const MAP: Record<Word, { label: string; tone: Tone }> = {
  healthy: { label: 'Healthy', tone: 'good' },
  no_runs: { label: 'No runs yet', tone: 'neutral' },
  all_good: { label: 'All good', tone: 'good' },
  slipping: { label: 'Slipping', tone: 'warn' },
  needs_you: { label: 'Needs you', tone: 'warn' },
  failing: { label: 'Failing', tone: 'bad' },
  trouble: { label: 'Trouble', tone: 'bad' },
}

export function ToneIcon({ tone, className }: { tone: Tone; className?: string }) {
  const p = { className, 'aria-hidden': true as const }
  return tone === 'good' ? <CheckCircle2 {...p} /> : tone === 'warn' ? <AlertCircle {...p} /> : tone === 'bad' ? <XCircle {...p} /> : <Circle {...p} />
}

/** Status is icon + word + muted tone, never colour alone. */
export function StatusWord({ word, count, className }: { word: Word; count?: number; className?: string }) {
  const { label, tone } = MAP[word]
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-sm', toneStyle(tone).text, className)}>
      <ToneIcon tone={tone} className="size-4 shrink-0" />
      {label}
      {count ? ` (${count})` : ''}
    </span>
  )
}
