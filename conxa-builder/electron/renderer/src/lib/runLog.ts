// Pure helpers for the run log (no React, no `@/` imports) so node:test can load it.
export type RunLineState = 'running' | 'done' | 'failed' | 'needs_you'
export type RunLine = { key: string; text: string; state: RunLineState }

/** One line per step: a later event for the same step replaces its text and state in place. */
export function upsertLine(lines: RunLine[], segment: number, step: number, text: string, state: RunLineState): RunLine[] {
  const key = `${segment}:${step}`
  const i = lines.findIndex((l) => l.key === key)
  if (i < 0) return [...lines, { key, text, state }]
  const next = lines.slice()
  next[i] = { key, text, state }
  return next
}

/** When a run ends, a step still shown as running ends the same way: stopped steps are not "still going". */
export function settleLines(lines: RunLine[], state: RunLineState): RunLine[] {
  return lines.map((l) => (l.state === 'running' ? { ...l, state } : l))
}

/** What the chat keeps after a run that worked. Built from the run's own reply, never by a model. */
export function runSummary(name: string, files: string[], warnings: string[]): string {
  return [`${name} finished.`, ...files.map((f) => `Saved file: ${f}`), ...warnings.map((w) => `Note: ${w}`)].join('\n')
}
