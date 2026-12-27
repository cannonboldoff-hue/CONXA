import { create } from 'zustand'
import { markRun } from '@/lib/runMarks'
import { holdsTurn } from '@/lib/runQueue'
import { setRunOrigin, useBrowserStore } from '@/store/browserStore'
import { CmdError, type BackendEvent } from '@/lib/ipc'
import { runMyWorkflow, stopMyWorkflow } from '@/api/myWorkflowsApi'
import { isStructuralLine, settleLines, upsertLine, type RunLine } from '@/lib/runLog'
import type { MyWorkflow, RunAnswer, RunAsk } from '@/api/myWorkflowsApi'

export type RunResult = { ok: boolean; message: string; reason?: string; ask?: RunAsk; popup_sent?: boolean; picture?: string }

/** The one run the person started from My workflows or Chat on this computer, until they press Done. */
/** ``onReplaced``: a run that did not work is about to leave the screen for another one, so its chat keeps a line about it. */
/** ``path``: the page the card is on; the run's browser belongs there, wherever the person is when it opens (UX-57). */
/** ``onNeedsPress``: given only for a start nobody pressed. The version there now cannot be undone, so nothing ran and the card waits for the person's press. */
type ChatCard = { itemId: string; path?: string; onSuccess: (result: RunResult) => void; onReplaced?: (result: RunResult) => void; onNeedsPress?: (message: string) => void }

export type ActiveRun = {
  logId: string
  workflow: MyWorkflow
  inputs: Record<string, string>
  lines: RunLine[]
  /** Phase codes and timings only: the Details view. */
  details: { phase: string; ms: number }[]
  /** Bumped each time a question is answered, so the second part of the run adds lines instead of overwriting. */
  segment: number
  status: 'running' | 'finished'
  /** After "Stop this run": waiting for the engine to end it, or it could not be reached (try again). */
  stopState?: 'stopping' | 'failed'
  chat?: ChatCard
  result?: RunResult
  /** A popup answer from this run is now waiting for the admin. */
  popupSent?: boolean
}

export const workflowKey = (w: { workspace_id: string; skill: string }) => `${w.workspace_id}\u0000${w.skill}`

type Store = {
  active: ActiveRun | null
  /** `chat`: the card that shows this run, and what to do when it works (fires once, even after an answered question). */
  start: (w: MyWorkflow, inputs: Record<string, string>, chat?: ChatCard) => Promise<void>
  answer: (answer: RunAnswer) => Promise<void>
  stop: () => Promise<void>
  /** Finish a run that is only waiting for an answer nobody will give. */
  abandon: () => void
  clear: () => void
  onEvent: (ev: BackendEvent) => void
}

async function drive(set: (fn: (s: Store) => Partial<Store>) => void, w: MyWorkflow, inputs: Record<string, string>, logId: string, answer?: RunAnswer, auto?: boolean) {
  try {
    const result = await runMyWorkflow(w, inputs, answer, logId, auto)
    set((s) => (s.active?.logId !== logId ? {} : {
      active: { ...s.active, status: 'finished', result, popupSent: s.active.popupSent || result.popup_sent, lines: settleLines(s.active.lines, result.ask ? 'needs_you' : result.ok ? 'done' : 'failed') },
    }))
    const now = useRunStore.getState().active
    if (!result.ask && now?.logId === logId && now.chat) markRun(now.chat.itemId, null)
    if (result.ok && !result.ask && now?.logId === logId) now.chat?.onSuccess(result)
  } catch (e) {
    const message = e instanceof Error ? e.message : 'This run could not start.'
    const chat = useRunStore.getState().active?.logId === logId ? useRunStore.getState().active?.chat : undefined
    if (chat?.onNeedsPress && e instanceof CmdError && e.code === 'needs_press') {
      markRun(chat.itemId, null)
      chat.onNeedsPress(message)   // before the run is cleared: that lets waiting lines go on
      set((s) => (s.active?.logId === logId ? { active: null } : {}))
      return
    }
    set((s) => (s.active?.logId !== logId ? {} : {
      active: { ...s.active, status: 'finished', result: { ok: false, message }, lines: settleLines(s.active.lines, 'failed') },
    }))
  }
}

export const useRunStore = create<Store>((set, get) => ({
  active: null,
  start: async (workflow, inputs, chat) => {
    const now = get().active
    if (holdsTurn(now)) return   // any other finished run is replaced, not a lock (BUG-02)
    if (now?.result && !now.result.ok) now.chat?.onReplaced?.(now.result)
    const logId = crypto.randomUUID()
    set({ active: { logId, workflow, inputs, lines: [], details: [], segment: 0, status: 'running', chat } })
    if (chat) markRun(chat.itemId, 'started')
    await drive(set, workflow, inputs, logId, undefined, Boolean(chat?.onNeedsPress))
  },
  answer: async (answer) => {
    const a = get().active
    if (!a) return
    // The resumed run says its question step again under the new segment: the old "needs you" line goes (BUG-18).
    set({ active: { ...a, status: 'running', result: undefined, stopState: undefined, segment: a.segment + 1, lines: a.lines.filter((l) => l.state !== 'needs_you') } })
    await drive(set, a.workflow, a.inputs, a.logId, answer)
  },
  stop: async () => {
    const a = get().active
    if (!a) return
    set({ active: { ...a, stopState: 'stopping' } })
    const waitingToSignIn = a.lines[a.lines.length - 1]?.state === 'needs_you'
    const reached = await stopMyWorkflow(a.logId).then((r) => r.stopped, () => false)
    // A run stopped while it waited for a sign-in takes its sign-in page with it: left up, the next run showed it beside
    // itself and read as if that run needed the sign-in (T-BUG-05).
    const view = useBrowserStore.getState().run
    if (reached && waitingToSignIn && view) void window.conxa.panel.closeRun({ runId: view.runId }).catch(() => undefined)
    // A stop that did not reach the run says so, so the button can be pressed again.
    if (!reached) set((s) => (s.active?.logId === a.logId && s.active.status === 'running' ? { active: { ...s.active, stopState: 'failed' } } : {}))
  },
  abandon: () =>
    set((s) => (s.active ? { active: { ...s.active, status: 'finished', result: { ok: false, message: 'You stopped this run.' }, lines: settleLines(s.active.lines, 'failed') } } : {})),
  clear: () => set({ active: null }),
  onEvent: (ev) => {
    const a = get().active
    if (!a || ev.log_id !== a.logId) return
    if (ev.phase === 'run_log') {
      const line = ev.line as { step: number; text: string; state: RunLine['state'] }
      if (isStructuralLine(line.text, line.state)) return
      set({ active: { ...a, lines: upsertLine(a.lines, a.segment, line.step, line.text, line.state) } })
    } else if (ev.phase === 'run_detail') {
      const d = ev.entry as { phase: string; ms: number }
      set({ active: { ...a, details: [...a.details, d].slice(-500) } })
    }
  },
}))

/** Done: the run's browser goes only now, and only because the person pressed it. */
export async function finishRun() {
  const mine = useRunStore.getState().active?.logId
  const browserRun = useBrowserStore.getState().run
  if (browserRun) await window.conxa.panel.closeRun({ runId: browserRun.runId }).catch(() => undefined)
  // Closing takes a moment: a run that started meanwhile is not this one's to put away (BUG-39).
  if (useRunStore.getState().active?.logId === mine) useRunStore.getState().clear()
}

setRunOrigin(() => {
  const a = useRunStore.getState().active
  return a?.status === 'running' ? a.chat?.path ?? null : null
})
