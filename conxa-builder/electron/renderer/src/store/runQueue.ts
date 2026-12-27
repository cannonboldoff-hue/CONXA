import { create } from 'zustand'
import { runBlock, runChatNote, runOutputs, type MyWorkflow, type RunOutput } from '@/api/myWorkflowsApi'
import { holdsTurn, nextStep } from '@/lib/runQueue'
import { markRun } from '@/lib/runMarks'
import { givenInputs, runSummary, type RunLine } from '@/lib/runLog'
import { finishRun, useRunStore } from '@/store/runStore'
import { useThreadStore } from '@/store/threadStore'

/** "Run A, then B, then C" in one chat message (PA-3), and a run that has to wait because another one is going (BUG-39).
 * One run at a time on this computer: each item starts only when the one before it has ended well and nothing else is
 * running. A failure or a Stop ends the line and asks the person; it never carries on by itself. A run that cannot be undone
 * waits for the person's own press. It lives here, not in a page, so leaving the chat does not lose the line. */
export type QueueItem = {
  workflow: MyWorkflow
  inputs: Record<string, string>
  state: 'waiting' | 'running' | 'done' | 'failed' | 'skipped'
  /** Cannot be undone, or not readable: the person presses Run for this one. */
  askFirst: boolean
  pressed: boolean
  reason?: string
  /** A failed run's step list, for the line written after its card is put away. */
  steps?: RunLine[]
}
export type Queue = {
  chatId: string
  items: QueueItem[]
  /** After a failure: the line waits for the person's answer. */
  asking: boolean
  /** The run in the way, while the line waits for it. */
  waitingFor?: string
  finished: boolean
}

type Store = {
  queues: Record<string, Queue>
  begin: (itemId: string, chatId: string, items: Pick<QueueItem, 'workflow' | 'inputs' | 'askFirst'>[]) => void
  press: (itemId: string, index: number, inputs?: Record<string, string>) => void
  carryOn: (itemId: string) => Promise<void>
  retry: (itemId: string) => Promise<void>
  stopHere: (itemId: string) => Promise<void>
}

const busy = () => holdsTurn(useRunStore.getState().active)

const patch = (itemId: string, fn: (q: Queue) => Queue) =>
  useRunQueue.setState((s) => (s.queues[itemId] ? { queues: { ...s.queues, [itemId]: fn(s.queues[itemId]) } } : {}))

const mark = (q: Queue, index: number, change: Partial<QueueItem>): Queue => ({
  ...q,
  items: q.items.map((it, i) => (i === index ? { ...it, ...change } : it)),
})

async function say(chatId: string, text: string, forItem: string, outputs?: RunOutput[], steps?: RunLine[]) {
  await runChatNote(chatId, text, forItem, outputs, undefined, steps).catch(() => undefined)
  await useThreadStore.getState().load(`chat:${chatId}`)
}

/** Puts away this line's own run, never one another chat started meanwhile. */
async function closeRun(itemId: string) {
  if (useRunStore.getState().active?.chat?.itemId !== itemId) return
  await finishRun()
}

/** What a line of one links its notes to: the card itself, so the card goes when the run has worked (RunReply `ran`). */
const noteFor = (itemId: string, q: Queue, index: number) => (q.items.length === 1 ? itemId : `${itemId}#${index}`)

/** Start the next waiting item if nothing is in the way. Safe to call again at any time. */
function pump(itemId: string) {
  const q = useRunQueue.getState().queues[itemId]
  if (!q) return
  const next = nextStep(q, busy())
  // Items still to come are remembered, so a chat can say they were not run if Conxa is closed first (BUG-55).
  if (next.do === 'wait' || next.do === 'press') markRun(itemId, 'queued')
  if (next.do === 'finish') void finish(itemId)
  if (next.do === 'wait') {
    const a = useRunStore.getState().active
    patch(itemId, (x) => ({ ...x, waitingFor: a?.workflow.name ?? 'another run' }))   // the subscription below calls pump again when it is free
  }
  if (next.do !== 'start') return                   // 'press': the card shows its own button
  const index = next.index
  const item = q.items[index]
  patch(itemId, (x) => ({ ...mark(x, index, { state: 'running' }), waitingFor: undefined }))
  const onSuccess = async ({ message }: { message: string }) => {
    const steps = useRunStore.getState().active?.lines
    await closeRun(itemId)
    // Its own line, linked to the step: the card stays until the whole line is done.
    await say(q.chatId, runSummary(item.workflow.name, runBlock(message, 'Downloaded files'), runBlock(message, 'Warning'), givenInputs(item.workflow.inputs, item.inputs)), noteFor(itemId, q, index), runOutputs(message), steps)
    patch(itemId, (x) => mark(x, index, { state: 'done' }))
    pump(itemId)
  }
  void useRunStore.getState().start(item.workflow, item.inputs, {
    itemId,
    onSuccess: (r) => void onSuccess(r),
    // Judged as safe to start by itself, but the version there now is not: this item waits for its own press.
    ...(item.askFirst ? {} : { onNeedsPress: () => patch(itemId, (x) => mark(x, index, { state: 'waiting', askFirst: true, pressed: false })) }),
  })
}

async function finish(itemId: string) {
  const q = useRunQueue.getState().queues[itemId]
  if (!q || q.finished) return
  patch(itemId, (x) => ({ ...x, finished: true }))
  const done = q.items.filter((i) => i.state === 'done').length
  const all = q.items.length
  // Linked to the card itself: this is what takes the card away (RunReply `ran`).
  if (all === 1 && done === 1) return
  await say(q.chatId, all === 1 ? `${q.items[0].workflow.name} didn’t finish.${q.items[0].reason ? ` ${q.items[0].reason}` : ''}` : done === all ? `All ${all} finished, in the order you asked.` : `${done} of ${all} finished.`, itemId, undefined, all === 1 ? q.items[0].steps : undefined)
}

export const useRunQueue = create<Store>(() => ({
  queues: {},
  begin: (itemId, chatId, items) => {
    useRunQueue.setState((s) => ({
      queues: {
        ...s.queues,
        [itemId]: { chatId, asking: false, finished: false, items: items.map((i) => ({ ...i, state: 'waiting', pressed: !i.askFirst })) },
      },
    }))
    pump(itemId)
  },
  press: (itemId, index, inputs) => {
    patch(itemId, (q) => mark(q, index, { pressed: true, ...(inputs ? { inputs } : {}) }))
    pump(itemId)
  },
  carryOn: async (itemId) => {
    const q = useRunQueue.getState().queues[itemId]
    if (!q) return
    await closeRun(itemId)
    patch(itemId, (x) => ({ ...x, asking: false }))
    pump(itemId)
  },
  retry: async (itemId) => {
    await closeRun(itemId)
    patch(itemId, (x) => ({ ...x, asking: false, items: x.items.map((i) => (i.state === 'failed' ? { ...i, state: 'waiting' as const, reason: undefined } : i)) }))
    pump(itemId)
  },
  stopHere: async (itemId) => {
    const q = useRunQueue.getState().queues[itemId]
    if (!q) return
    await closeRun(itemId)
    patch(itemId, (x) => ({ ...x, asking: false, items: x.items.map((i) => (i.state === 'waiting' ? { ...i, state: 'skipped' as const } : i)) }))
    await finish(itemId)
  },
}))

// A run that ended without working ends the line and asks; a run that ended or was cleared lets a waiting line start.
useRunStore.subscribe((state) => {
  const a = state.active
  const { queues } = useRunQueue.getState()
  if (a?.chat && a.status === 'finished' && a.result && !a.result.ok && !a.result.ask) {
    const q = queues[a.chat.itemId]
    const index = q ? q.items.findIndex((i) => i.state === 'running') : -1
    if (q && index >= 0) {
      patch(a.chat.itemId, (x) => ({ ...mark(x, index, { state: 'failed', reason: a.result?.reason || a.result?.message, steps: a.lines }), asking: true }))
      // A line of one keeps its failed card on screen until Done; its note is written then (finish).
      if (q.items.length > 1) void say(q.chatId, `${q.items[index].workflow.name} didn’t finish.${a.result.reason ? ` ${a.result.reason}` : ''}`, noteFor(a.chat.itemId, q, index), undefined, a.lines)
    }
  }
  if (!busy()) Object.keys(queues).forEach(pump)
})
