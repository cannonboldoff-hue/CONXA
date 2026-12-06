import { cmd } from '@/lib/ipc'

export type MyWorkflowInput = { name: string; label?: string; optional?: boolean; sensitive?: boolean }
export type MyWorkflow = {
  workspace_id: string
  skill: string
  name: string
  description: string
  inputs: MyWorkflowInput[]
}
export type MyWorkflows = { workflows: MyWorkflow[]; problem: string }

export const myWorkflows = (refresh: boolean) => cmd<MyWorkflows>('my_workflows', { refresh })

export type RunChoice = { id: string; label: string; role?: string }
export type RunAsk = { step_index: number; title: string; message: string; choices: RunChoice[] }
export type RunAnswer = { step_index: number; choice: string }

/** `ask` means the run is paused on a popup until the person picks one of its choices. */
export const runMyWorkflow = (w: MyWorkflow, inputs: Record<string, string>, answer?: RunAnswer, logId?: string) =>
  cmd<{ ok: boolean; message: string; ask?: RunAsk }>('my_workflow_run', { workspace_id: w.workspace_id, skill: w.skill, inputs, answer, log_id: logId })

/** Event `{phase:'run_log', log_id, line}`: one plain line per step. Event `{phase:'run_detail', log_id, entry}`: step codes only. */
export type PlainLogLine = { step: number; text: string; state: 'running' | 'done' | 'failed' | 'needs_you'; ts: number }
export const stopMyWorkflow = (logId: string) => cmd<{ stopped: boolean }>('my_workflow_stop', { log_id: logId })

export const pauseSchedule = (id: string, enabled: boolean) => cmd<{ enabled: boolean }>('my_schedule_pause', { id, enabled })
export const runScheduleNow = (id: string) => cmd<{ started: boolean }>('my_schedule_run_now', { id })

export type MyRun = { at: number; workspace_id: string; skill: string; name: string; ok: boolean; message: string; duration_ms: number; waiting?: boolean; kind?: string }

export type ChatReply =
  | { tool: 'list' }
  | { tool: 'status' }
  | { tool: 'help' }
  | { tool: 'run'; workspace_id: string; skill: string; inputs: Record<string, string> }
  | { tool: 'schedule'; workspace_id: string; skill: string; inputs: Record<string, string>; cron: string; when: string }

export const runChatInfo = () => cmd<{ goes_to: string; local: string }>('run_chat_info')

/** Only ever a proposal: running and scheduling wait for the person's button. */
export const runChat = (message: string, chatId?: string) => cmd<{ reply: ChatReply; goes_to: string }>('run_chat', { message, chat_id: chatId })

export const scheduleMyWorkflow = (w: MyWorkflow, inputs: Record<string, string>, cron: string) =>
  cmd<{ when: string; problem?: string }>('my_workflow_schedule', { workspace_id: w.workspace_id, skill: w.skill, inputs, cron })

export type MySchedule = { id: string; name: string; when: string; next_run_at: string | null; last: string | null; enabled: boolean; waiting_since?: string | null }

export const mySchedules = () => cmd<{ schedules: MySchedule[] }>('my_schedules')

export const deleteMySchedule = (id: string) => cmd<{ ok: boolean }>('my_schedule_delete', { id })

export const myWorkflowHistory = () => cmd<{ runs: MyRun[] }>('my_workflow_history')

/** The engine's reply lists saved files and warnings as indented blocks under a heading. */
export function runBlock(message: string, heading: 'Downloaded files' | 'Warning'): string[] {
  const lines = message.split(/\r?\n/)
  const start = lines.indexOf(`${heading}:`)
  if (start < 0) return []
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => !l.startsWith('  '))
  return rest.slice(0, end < 0 ? rest.length : end).map((l) => l.trim()).filter(Boolean)
}
