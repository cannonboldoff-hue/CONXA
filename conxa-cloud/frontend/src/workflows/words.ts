import type { FailureType, RunResult, RunRow, Trigger } from '@/api/adminApi'

export const TRIGGER_WORD: Record<Trigger, string> = { manual: 'By hand', chat: 'Chat', scheduled: 'Schedule', list: 'List' }

/** Plain words for a failure kind; unknown kinds are de-snaked rather than hidden. */
export function kindWord(kind: FailureType | string | null | undefined): string {
  if (!kind) return 'Something unexpected'
  const w = kind.replace(/_/g, ' ')
  return w[0]!.toUpperCase() + w.slice(1)
}

export function resultWord(r: Pick<RunRow, 'result' | 'stopped_at_step'>): string {
  const s = r.stopped_at_step
  if (r.result === 'worked') return 'Worked'
  if (r.result === 'running') return 'Running'
  if (r.result === 'no_finish') return 'No word from the computer'
  if (r.result === 'needed_person') return 'Waited for a person'
  return s ? `Stopped at step ${s.index + 1}, “${s.name}”` : 'Failed'
}

export const RESULT_FILTER: { v: '' | RunResult; l: string }[] = [
  { v: '', l: 'All' },
  { v: 'worked', l: 'Worked' },
  { v: 'needed_person', l: 'Needed a person' },
  { v: 'failed', l: 'Failed' },
  { v: 'running', l: 'Running' },
]

export function whenWord(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
}
