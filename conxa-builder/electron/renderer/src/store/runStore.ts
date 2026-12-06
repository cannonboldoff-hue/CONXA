import { create } from 'zustand'
import type { BackendEvent } from '@/lib/ipc'
import { runMyWorkflowLogged, myWorkflowStop } from '@/lib/shellCmd'
import { settleLines, upsertLine, type RunLine } from '@/lib/runLog'
import type { MyWorkflow, RunAnswer, RunAsk } from '@/api/myWorkflowsApi'

export type RunResult = { ok: boolean; message: string; ask?: RunAsk }

/** The one run the person started from My workflows or Chat on this computer, until they press Done. */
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
  result?: RunResult
}

export const workflowKey = (w: { workspace_id: string; skill: string }) => `${w.workspace_id}\u0000${w.skill}`

type Store = {
  active: ActiveRun | null
  /** What was typed in each workflow's form this session (never saved to disk). */
  drafts: Record<string, Record<string, string>>
  setDraft: (key: string, values: Record<string, string>) => void
  start: (w: MyWorkflow, inputs: Record<string, string>) => Promise<void>
  answer: (answer: RunAnswer) => Promise<void>
  stop: () => Promise<void>
  /** Finish a run that is only waiting for an answer nobody will give. */
  abandon: () => void
  clear: () => void
  onEvent: (ev: BackendEvent) => void
}

async function drive(set: (fn: (s: Store) => Partial<Store>) => void, w: MyWorkflow, inputs: Record<string, string>, logId: string, answer?: RunAnswer) {
  try {
    const result = await runMyWorkflowLogged(w, inputs, logId, answer)
    set((s) => (s.active?.logId !== logId ? {} : {
      active: { ...s.active, status: 'finished', result, lines: settleLines(s.active.lines, result.ask ? 'needs_you' : result.ok ? 'done' : 'failed') },
    }))
  } catch (e) {
    const message = e instanceof Error ? e.message : 'This run could not start.'
    set((s) => (s.active?.logId !== logId ? {} : {
      active: { ...s.active, status: 'finished', result: { ok: false, message }, lines: settleLines(s.active.lines, 'failed') },
    }))
  }
}

export const useRunStore = create<Store>((set, get) => ({
  active: null,
  drafts: {},
  setDraft: (key, values) => set((s) => ({ drafts: { ...s.drafts, [key]: values } })),
  start: async (workflow, inputs) => {
    if (get().active) return
    const logId = crypto.randomUUID()
    set({ active: { logId, workflow, inputs, lines: [], details: [], segment: 0, status: 'running' } })
    await drive(set, workflow, inputs, logId)
  },
  answer: async (answer) => {
    const a = get().active
    if (!a) return
    set({ active: { ...a, status: 'running', result: undefined, segment: a.segment + 1 } })
    await drive(set, a.workflow, a.inputs, a.logId, answer)
  },
  stop: async () => {
    const a = get().active
    if (a) await myWorkflowStop(a.logId).catch(() => undefined)
  },
  abandon: () =>
    set((s) => (s.active ? { active: { ...s.active, status: 'finished', result: { ok: false, message: 'You stopped this run.' }, lines: settleLines(s.active.lines, 'failed') } } : {})),
  clear: () => set({ active: null }),
  onEvent: (ev) => {
    const a = get().active
    if (!a || ev.log_id !== a.logId) return
    if (ev.phase === 'run_log') {
      const line = ev.line as { step: number; text: string; state: RunLine['state'] }
      set({ active: { ...a, lines: upsertLine(a.lines, a.segment, line.step, line.text, line.state) } })
    } else if (ev.phase === 'run_detail') {
      const d = ev.entry as { phase: string; ms: number }
      set({ active: { ...a, details: [...a.details, d].slice(-500) } })
    }
  },
}))
