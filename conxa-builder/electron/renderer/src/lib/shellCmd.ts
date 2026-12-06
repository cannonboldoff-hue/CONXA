// Backend calls for the two-tab shell, typed here until they move into the api/ wrappers.
import { cmd } from '@/lib/ipc'
import type { Chat } from '@/api/conversationApi'
import type { ChatReply, MyWorkflow, RunAnswer, RunAsk } from '@/api/myWorkflowsApi'

export type ChatRow = Chat & { pinned?: boolean; archived?: boolean; title_locked?: boolean; mode?: 'run' | 'plan' }

export const chatListFlagged = (archived = false) => cmd<{ chats: ChatRow[] }>('chat_list', { archived })
export const chatCreateRun = () => cmd<{ chat: ChatRow }>('chat_create', { mode: 'run' })
export const chatPin = (chat_id: string, pinned: boolean) => cmd<{ chat: ChatRow }>('chat_pin', { chat_id, pinned })
export const chatArchive = (chat_id: string, archived: boolean) => cmd<{ chat: ChatRow }>('chat_archive', { chat_id, archived })
export const runChatIn = (message: string, chat_id: string) =>
  cmd<{ reply: ChatReply; goes_to: string }>('run_chat', { message, chat_id })

export type Marks = { pinned: string[]; archived: string[] }
export const workflowMarks = () => cmd<Marks>('workflow_marks')
export const workflowPin = (workflow_id: string, pinned: boolean) => cmd<Marks>('workflow_pin', { workflow_id, pinned })
export const workflowArchive = (workflow_id: string, archived: boolean) => cmd<Marks>('workflow_archive', { workflow_id, archived })

/** Same as runMyWorkflow, tagged so the run's plain lines (events `run_log`) can be followed. */
export const runMyWorkflowLogged = (w: MyWorkflow, inputs: Record<string, string>, log_id: string, answer?: RunAnswer) =>
  cmd<{ ok: boolean; message: string; ask?: RunAsk }>('my_workflow_run', { workspace_id: w.workspace_id, skill: w.skill, inputs, answer, log_id })
export const myWorkflowStop = (log_id: string) => cmd<{ stopped: boolean }>('my_workflow_stop', { log_id })
