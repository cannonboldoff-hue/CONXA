export function ago(ms: number): string {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60_000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

/** "over an hour" / "3 hours" / "2 days" for how long something has waited. */
export function waited(ms: number): string {
  const h = Math.floor((Date.now() - ms) / 3_600_000)
  if (h < 1) return 'less than an hour'
  if (h < 2) return 'over an hour'
  if (h < 48) return `${h} hours`
  return `${Math.floor(h / 24)} days`
}
