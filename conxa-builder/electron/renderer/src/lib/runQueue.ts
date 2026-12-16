/** What a line of runs ("run A, then B, then C", or a run waiting its turn) does next. Pure, so it can be tested; the
 *  store in `store/runQueue.ts` does what this says. */
export type LineItem = { state: 'waiting' | 'running' | 'done' | 'failed' | 'skipped'; askFirst: boolean; pressed: boolean }
export type Line = { finished: boolean; asking: boolean; items: LineItem[] }
export type Next =
  | { do: 'idle' }                    // a run is going, or the line asked the person and waits for the answer
  | { do: 'finish' }                  // nothing left to start
  | { do: 'press' }                   // the next one cannot be undone: it waits for the person's own press
  | { do: 'wait' }                    // another run is in the way: start when it is free
  | { do: 'start'; index: number }

/** Whether the run on this computer is still in the way of the next one. A run that worked stays in the way until its chat
 *  has its result and its browser is closed: a next run started earlier took its place, and the chat was never told
 *  (BUG-54). A failed or stopped one is not in the way (BUG-29). */
export function holdsTurn(a: { status: string; result?: { ok?: boolean; ask?: unknown }; chat?: unknown } | null | undefined): boolean {
  if (!a) return false
  return a.status === 'running' || Boolean(a.result?.ask) || Boolean(a.result?.ok && a.chat)
}

export function nextStep(line: Line, busy: boolean): Next {
  if (line.finished || line.asking || line.items.some((i) => i.state === 'running')) return { do: 'idle' }
  const index = line.items.findIndex((i) => i.state === 'waiting')
  if (index < 0) return { do: 'finish' }
  if (line.items[index].askFirst && !line.items[index].pressed) return { do: 'press' }
  return busy ? { do: 'wait' } : { do: 'start', index }
}

/** Chat requests whose run is being started by "Auto approve" but is not on screen yet (it may be reading attached files).
 *  A press of that card's "Run now" in this gap must not start a second run of the same request (EZ-58). */
const starting = new Set<string>()
export const claimRequest = (id: string): boolean => (starting.has(id) ? false : Boolean(starting.add(id)))
export const releaseRequest = (id: string) => void starting.delete(id)
export const requestStarting = (id: string) => starting.has(id)
