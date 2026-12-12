/** What a chat card's run was doing, kept on this computer so a chat can say what happened after Conxa was closed (BUG-55).
 *  Only a mark left by an earlier opening of Conxa says anything; in this one the run itself is on screen. */
export type RunMark = 'queued' | 'started'

const KEY = 'conxa.run-marks'
const OPENING = crypto.randomUUID()
type Marks = Record<string, { mark: RunMark; opening: string }>

const read = (): Marks => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Marks
  } catch {
    return {}
  }
}

export function markRun(itemId: string, mark: RunMark | null) {
  const { [itemId]: _was, ...rest } = read()
  const next = mark ? { ...rest, [itemId]: { mark, opening: OPENING } } : rest
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(next).slice(-100))))
}

export function cutShort(itemId: string): string {
  const found = read()[itemId]
  if (!found || found.opening === OPENING) return ''
  return found.mark === 'queued'
    ? 'Not run: Conxa was closed before its turn. Nothing was done.'
    : 'Cut short when Conxa was closed. Nothing more was done.'
}
