// Human Edit sends only what was changed. A step kind's save form builds a whole patch; sending it as-is reset waits the
// compiler wrote, emptied anchors and re-derived recovery on a save that only renamed the step (BUILD-104 (6)).

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The keys of `next` that differ from `base` (the same form built from the saved values). `validation` is compared
 * one level down, since the backend merges it; everything else is sent whole or not at all. */
export function changedOnly(next: Record<string, unknown>, base: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(next)) {
    const before = base[key]
    if (same(value, before)) continue
    out[key] = key === 'validation' && isObject(value) && isObject(before) ? changedOnly(value, before) : value
  }
  return out
}
