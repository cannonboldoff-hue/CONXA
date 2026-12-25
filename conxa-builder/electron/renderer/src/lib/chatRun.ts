import type { QueryClient } from '@tanstack/react-query'
import { runBlock, runChatNote, runOutputs, type MyWorkflow } from '@/api/myWorkflowsApi'
import { givenInputs, runSummary } from '@/lib/runLog'
import { finishRun } from '@/pages/MyWorkflowRunPage'
import { useRunStore } from '@/store/runStore'
import { useThreadStore } from '@/store/threadStore'

/** A run shown on one chat card. If it works, its browser closes and the chat keeps a summary; a failed one stays to be read. */
export function startChatRun(qc: QueryClient, chatId: string, itemId: string, workflow: MyWorkflow, inputs: Record<string, string>, onNeedsPress?: (message: string) => void) {
  const onSuccess = async ({ message }: { message: string }) => {
    // The summary goes into the chat first: put away before it, the card showed a live "Run now" for a moment and a press
    // there ran the request a second time (EZ-58). The run keeps its turn until its chat has the result (BUG-54).
    try {
      await runChatNote(chatId, runSummary(workflow.name, runBlock(message, 'Downloaded files'), runBlock(message, 'Warning'), givenInputs(workflow.inputs, inputs)), itemId, runOutputs(message))
      await useThreadStore.getState().load(`chat:${chatId}`)
    } finally {
      await finishRun()
    }
  }
  const onReplaced = async ({ reason, message }: { reason?: string; message: string }) => {
    await runChatNote(chatId, `${workflow.name} didn’t finish. ${reason || message}`, itemId)
    await useThreadStore.getState().load(`chat:${chatId}`)
  }
  void useRunStore
    .getState()
    .start(workflow, inputs, { itemId, path: `/chat/${chatId}`, onSuccess: (r) => void onSuccess(r), onReplaced: (r) => void onReplaced(r), onNeedsPress })
    .finally(() => qc.invalidateQueries({ queryKey: ['my-workflow-history'] }))
}
