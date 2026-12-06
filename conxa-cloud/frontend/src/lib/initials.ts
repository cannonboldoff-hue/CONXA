/** First letters of up to two words, upper case; '?' when there is nothing to use. */
export function initials(name: string): string {
  const letters = name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase())
  return letters.join('') || '?'
}
