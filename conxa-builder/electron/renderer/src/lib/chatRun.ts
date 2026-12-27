import type { QueryClient } from '@tanstack/react-query'
import { runBlock, runChatNote, runOutputs, type MyWorkflow } from '@/api/myWorkflowsApi'
import { givenInputs, runSummary } from '@/lib/runLog'
import { finishRun, useRunStore } from '@/store/runStore'
import { useThreadStore } from '@/store/threadStore'

/** The line a failed run leaves in its chat, with what "Run again" and "Report this problem" need. Passwords are never kept. */
export function failedNote(workflow: MyWorkflow, inputs: Record<string, string>, why: string) {
  const secret = workflow.inputs.filter((i) => i.sensitive).map((i) => inputs[i.name]).filter(Boolean)
  const reason = secret.reduce((said, v) => said.split(v).join('•••'), why)
  const kept = Object.fromEntries(workflow.inputs.filter((i) => !i.sensitive && inputs[i.name]).map((i) => [i.name, inputs[i.name]]))
  const used = givenInputs(workflow.inputs, inputs)
  return {
    text: `${workflow.name} didn’t finish.${reason ? ` ${reason}` : ''}${used.length ? `\nUsed — ${used.join(' · ')}` : ''}`,
    failed: { workspace_id: workflow.workspace_id, skill: workflow.skill, name: workflow.name, ok: false, message: '', reason, at: Date.now() / 1000, inputs: kept },
  }
}

/** A run shown on one chat card. If it works, its browser closes and the chat keeps a summary; a failed one stays to be read. */
export function startChatRun(qc: QueryClient, chatId: string, itemId: string, workflow: MyWorkflow, inputs: Record<string, string>, onNeedsPress?: (message: string) => void) {
  const onSuccess = async ({ message }: { message: string }) => {
    const steps = useRunStore.getState().active?.lines
    // The summary goes into the chat first: put away before it, the card showed a live "Run now" for a moment and a press
    // there ran the request a second time (EZ-58). The run keeps its turn until its chat has the result (BUG-54).
    try {
      await runChatNote(chatId, runSummary(workflow.name, runBlock(message, 'Downloaded files'), runBlock(message, 'Warning'), givenInputs(workflow.inputs, inputs)), itemId, runOutputs(message), undefined, steps)
      await useThreadStore.getState().load(`chat:${chatId}`)
    } finally {
      await finishRun()
    }
  }
  const onReplaced = async ({ reason, message }: { reason?: string; message: string }) => {
    const note = failedNote(workflow, inputs, reason || message)
    await runChatNote(chatId, note.text, itemId, undefined, note.failed, useRunStore.getState().active?.lines)
    await useThreadStore.getState().load(`chat:${chatId}`)
  }
  void useRunStore
    .getState()
    .start(workflow, inputs, { itemId, path: `/chat/${chatId}`, onSuccess: (r) => void onSuccess(r), onReplaced: (r) => void onReplaced(r), onNeedsPress })
    .finally(() => qc.invalidateQueries({ queryKey: ['my-workflow-history'] }))
}
