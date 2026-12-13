// Pure helpers for the run log (no React, no `@/` imports) so node:test can load it.
export type RunLineState = 'running' | 'done' | 'failed' | 'needs_you'
export type RunLine = { key: string; text: string; state: RunLineState }

/** Steps that only hold the place of a tab or window change ("The click opens a new tab", "Popup"): not shown in the simple
 *  run list unless they fail. The run's details still list every step (UX-26). */
export function isStructuralLine(text: string, state: RunLineState): boolean {
  return state !== 'failed' && state !== 'needs_you' && /^(the click opens a new tab|open a new tab|popup|switch (to )?(the )?(other |new |first )?tab)\.?$/i.test(text.trim())
}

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

/** "extended_forecast_for" as a person would say it: "Extended forecast for". */
export function outputLabel(name: string): string {
  const t = name.replace(/_+/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** A value that only says its own label again ("Your response has been recorded: Your response has been recorded."): ends, case and
 * punctuation do not make it new words (UX-26, UX-38, UX-51). */
export function repeatsLabel(value: unknown, name: string): boolean {
  const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return plain(String(value ?? '')) === plain(outputLabel(name))
}

/** A table or list the run read: rows of objects, or a plain list. Anything else is not one. */
export function outputRows(value: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(value) || !value.length) return null
  if (value.every((r) => r && typeof r === 'object' && !Array.isArray(r))) return value as Record<string, unknown>[]
  return value.map((v) => ({ Value: v }))
}

/** A table the run read as spreadsheet text (CSV): a quoted cell when it holds a comma, quote or line break. */
export function outputCsv(rows: Record<string, unknown>[]): string {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const cell = (v: unknown) => (/[",\r\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''))
  return [columns.map(cell).join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n')
}

/** One value as a person reads it: words as they are, an object as "name: value" pairs, never raw braces (UX-07). */
export function plainValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${outputLabel(k)} ${plainValue(v)}`).join(', ')
  }
  if (Array.isArray(value)) return value.map(plainValue).join(', ')
  return String(value ?? '')
}

/** What the run read, as lines for the chat note: one line for a value, a short list for a table. */
export function outputLines(outputs: { name: string; value: unknown }[]): string[] {
  return outputs.flatMap(({ name, value }) => {
    const rows = outputRows(value)
    if (!rows) {
      const said = plainValue(value)
      // A value that is only its own name ("Displays an ad on page load: Displays an ad on page load") reads once (UX-26).
      return [repeatsLabel(said, name) ? said : `${outputLabel(name)}: ${said}`]
    }
    return [
      `${outputLabel(name)} (${rows.length} row${rows.length === 1 ? '' : 's'}):`,
      ...rows.slice(0, 10).map((r) => `  - ${Object.values(r).map((v) => String(v ?? '')).filter((v) => v.trim()).join(' · ')}`),
      ...(rows.length > 10 ? [`  …and ${rows.length - 10} more`] : []),
    ]
  })
}

/** What a run was given, in the person's own words: a password never shows, a long value is cut (UX-19). */
export function givenInputs(
  fields: { name: string; label?: string; sensitive?: boolean }[],
  values: Record<string, string>,
): string[] {
  return fields
    .filter((i) => !i.sensitive && values[i.name]?.trim())
    .map((i) => `${i.label || i.name.replace(/_/g, ' ')}: ${values[i.name].trim().slice(0, 80)}`)
}

/** What the chat keeps after a run that worked. Built from the run's own reply, never by a model. */
export function runSummary(
  name: string,
  files: string[],
  warnings: string[],
  outputs: { name: string; value: unknown }[] = [],
  used: string[] = [],
): string {
  return [`${name} finished.`, ...(used.length ? [`Used — ${used.join(' · ')}`] : []), ...outputLines(outputs), ...files.map((f) => `Saved file: ${f}`), ...warnings.map((w) => `Note: ${w}`)].join('\n')
}
