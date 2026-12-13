import { useSyncExternalStore } from 'react'
import { stepList, type ListProgress } from '@/api/runListApi'
import { errorMessage } from '@/api/workflowApi'
import { useBrowserStore } from '@/store/browserStore'

/** The one list on this computer that is running now. It lives here, not in a page, so going to another page does not stop
 * it, and a second list cannot start beside it (BUG-33). Closing Conxa still stops it safely: the row in hand is marked
 * "check by hand" and is never run twice. */
export type ListRun = { key: string; name: string; batchId: string; file?: string; progress?: ListProgress; running: boolean; stopping?: boolean; error?: string }

let current: ListRun | null = null
let stopAfterRow = false
const listeners = new Set<() => void>()
const set = (next: ListRun | null) => {
  current = next
  listeners.forEach((l) => l())
}

/** `progress` is what the page showed when the person pressed Run, so it does not flash "0 of 4 finished" until a row ends (UX-44). */
export function startListRun(key: string, name: string, batchId: string, afterRow?: () => void, progress?: ListProgress,
  { file, onEnd, approved }: { file?: string; onEnd?: (end: ListProgress) => void; approved?: boolean } = {}): void {
  if (current?.running) return
  stopAfterRow = false
  set({ key, name, batchId, file, running: true, progress })
  useBrowserStore.getState().setHold(true)
  void (async () => {
    try {
      let now: ListProgress
      do {
        now = await stepList(batchId, undefined, approved)
        set({ ...(current as ListRun), progress: now })
        afterRow?.()
      } while (!stopAfterRow && !now.stopped && now.remaining > 0)
      set({ ...(current as ListRun), running: false })
      useBrowserStore.getState().setHold(false)
      onEnd?.(now)
    } catch (e) {
      set({ ...(current as ListRun), running: false, error: errorMessage(e, 'The list could not be used.') })
      useBrowserStore.getState().setHold(false)
    }
  })()
}

/** A finished list's numbers stay on the page only until the person picks another file (UX-48). A running list is never cleared. */
export function clearFinishedListRun(): void {
  if (current && !current.running) set(null)
}

export const stopListRun = () => {
  stopAfterRow = true
  if (current?.running) set({ ...current, stopping: true })
}

// Closing in the middle of a list asks first (T-BUG-51); the main process shows the question (main.js).
if (typeof window !== 'undefined') window.addEventListener('beforeunload', (e) => {
  if (!current?.running) return
  e.preventDefault()
  e.returnValue = ''
})

export const useListRun = (): ListRun | null =>
  useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => current)
