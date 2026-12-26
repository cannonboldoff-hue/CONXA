import { create } from 'zustand'
import type { GuideId } from '@/lib/tourScripts'
import { MODE_STORAGE_KEY } from '@/lib/shellMode'

// Tour progress is a per-viewer convenience: it lives only in localStorage, never in a build or publish output.
const KEY = 'conxa.tour.v1'

type Persisted = { mode: 'beginner' | 'experienced' | null; demo: GuideId | null; step: number; done: GuideId[]; introSeen: boolean }
const EMPTY: Persisted = { mode: null, demo: null, step: 0, done: [], introSeen: false }

/** True on a computer that used Conxa before this launch: the shell remembers its tab on every run. Read once, at
 * import, before the shell writes it. */
export const usedBefore = (() => {
  try {
    return window.localStorage.getItem(MODE_STORAGE_KEY) !== null
  } catch {
    return false
  }
})()

function load(): Persisted {
  try {
    const p = JSON.parse(window.localStorage.getItem(KEY) || 'null') as Partial<Persisted> | null
    if (!p) return EMPTY
    return {
      mode: p.mode === 'beginner' || p.mode === 'experienced' ? p.mode : null,
      demo: (p.demo as GuideId) ?? null,
      step: Number.isInteger(p.step) && (p.step as number) >= 0 ? (p.step as number) : 0,
      done: Array.isArray(p.done) ? (p.done as GuideId[]) : [],
      introSeen: p.introSeen === true,
    }
  } catch {
    return EMPTY
  }
}

type TourState = Persisted & {
  /** True while the demo picker is open (first launch as Beginner, or Replay). */
  picking: boolean
  setMode: (m: 'beginner' | 'experienced') => void
  setPicking: (p: boolean) => void
  start: (d: GuideId) => void
  setStep: (i: number) => void
  finish: () => void
  seeIntro: () => void
}

export const useTourStore = create<TourState>((set, get) => {
  const upd = (patch: Partial<Persisted> & { picking?: boolean }) => {
    set(patch)
    const { mode, demo, step, done, introSeen } = get()
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ mode, demo, step, done, introSeen }))
    } catch {
      /* per-viewer convenience only */
    }
  }
  const saved = load()
  return {
    ...saved,
    // A practice left half done cannot be resumed (its browser and draft are gone, and the window would open locked):
    // offer the picker again instead, with "Not now" (which an 'experienced' person gets).
    mode: saved.demo ? 'experienced' : saved.mode,
    demo: null,
    step: 0,
    picking: saved.demo !== null && saved.demo !== 'chat',   // the Chat guide has no picker: Settings replays it
    setMode: (mode) => upd({ mode, picking: mode === 'beginner' && !get().demo }),
    setPicking: (picking) => set({ picking }),
    start: (demo) => upd({ mode: 'beginner', demo, step: 0, picking: false }),
    setStep: (step) => upd({ step }),
    seeIntro: () => upd({ introSeen: true }),
    finish: () => {
      const d = get().demo
      upd({ demo: null, step: 0, done: d ? [...new Set([...get().done, d])] : get().done })
    },
  }
})

/** True while a demo is in progress. */
export const tourActive = (s: Pick<Persisted, 'mode' | 'demo'>) => s.mode === 'beginner' && s.demo !== null
