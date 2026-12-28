import type { RunLine } from '@/lib/runLog'
import type { ThreadItem } from '@/lib/thread'
import type { QueryClient } from '@tanstack/react-query'
import { cmd } from '@/lib/ipc'
import { APPS_KEY } from '@/store/applicationsStore'

export type MyWorkflowInput = { name: string; label?: string; optional?: boolean; sensitive?: boolean; enum?: string[]; date_order?: 'DMY' | 'MDY' | 'YMD' }
export type MyWorkflow = {
  /** The questions of the workflow's "confirm before" steps: a list asks them once, up front. */
  confirm_goals?: string[]
  workspace_id: string
  skill: string
  name: string
  description: string
  inputs: MyWorkflowInput[]
  /** Inputs that are the path of a file to upload. */
  file_inputs?: string[]
}
export type MyWorkflows = { workflows: MyWorkflow[]; problem: string }

export const myWorkflows = (refresh: boolean) => cmd<MyWorkflows>('my_workflows', { refresh })

/** Fetch what the admin shared. A new workflow can bring apps to sign in to, so My applications is read again too. */
export async function downloadWorkflows(qc: QueryClient): Promise<MyWorkflows> {
  const got = await myWorkflows(true)
  void qc.invalidateQueries({ queryKey: APPS_KEY })
  return got
}

export type RunChoice = { id: string; label: string; role?: string }
export type PopupField = { label: string; kind: string }
/** `fields` and `signature` come with a popup nobody recorded: its text boxes, and which popup it is. */
export type RunAsk = { step_index: number; title: string; message: string; choices: RunChoice[]; fields?: PopupField[]; signature?: Record<string, unknown> }
/** How often a popup's answer applies: not again, whenever the popup shows, or waited for at this step. */
export type Often = 'once' | 'sometimes' | 'always'
export type RunAnswer = { step_index: number; choice: string; fills?: Record<string, string>; often?: Often }

/** `ask` means the run is paused on a popup until the person picks one of its choices. */
/** ``auto``: nobody pressed Run for this one. Refused with `needs_press` when the version that would run now cannot be undone. */
export const runMyWorkflow = (w: MyWorkflow, inputs: Record<string, string>, answer?: RunAnswer, logId?: string, auto?: boolean) =>
  cmd<{ ok: boolean; message: string; reason?: string; ask?: RunAsk; popup_sent?: boolean; picture?: string }>('my_workflow_run', { workspace_id: w.workspace_id, skill: w.skill, inputs, answer, log_id: logId, auto })

/** Event `{phase:'run_log', log_id, line}`: one plain line per step. Event `{phase:'run_detail', log_id, entry}`: step codes only. */
export type PlainLogLine = { step: number; text: string; state: 'running' | 'done' | 'failed' | 'needs_you'; ts: number }
export const stopMyWorkflow = (logId: string) => cmd<{ stopped: boolean }>('my_workflow_stop', { log_id: logId })

export const pauseSchedule = (id: string, enabled: boolean) => cmd<{ enabled: boolean }>('my_schedule_pause', { id, enabled })
export const runScheduleNow = (id: string) => cmd<{ started: boolean }>('my_schedule_run_now', { id })

export type MyRun = { at: number; workspace_id: string; skill: string; name: string; ok: boolean; message: string; duration_ms: number; waiting?: boolean; kind?: string; reason?: string }

/** Files attached in chat: what code offers to do with them. */
export type ChatFiles = { paths: string[]; list?: string; rows?: number; read?: boolean; upload?: boolean; goes_to?: string }
type Picked = { workspace_id: string; skill: string; inputs: Record<string, string>; missing: string[]; ask_first?: boolean; /** Inputs whose value may have been cut short: the person looks first (BUG-48). */ check?: string[]; left_out?: string; files?: ChatFiles; /** Code changed the model's pick to the workflow named: never run without a press. */ overrode?: boolean }

/** One step of "run A, then B": the same fields as a single run, plus its name. */
export type QueuedPick = Picked & { name: string }

export type ChatReply =
  | { tool: 'list' }
  | { tool: 'status' }
  | { tool: 'help'; attached?: string[] }
  | ({ tool: 'run' } & Picked)
  | { tool: 'run_many'; runs: QueuedPick[]; attached?: string[] }
  | ({ tool: 'schedule'; cron: string; when: string } & Picked)

export const runChatNote = (chatId: string, text: string, forItem: string, outputs?: RunOutput[], failed?: ReportedRun, steps?: RunLine[]) => cmd('run_chat_note', { chat_id: chatId, text, for: forItem, outputs, failed, steps })
/** `item_id`: the request just put in the chat, the only one "Auto approve" may start (MD-46). */
export const openRunChat = (w: { workspace_id: string; skill: string; inputs_used?: Record<string, string>; chat_id?: string }) =>
  cmd<{ chat_id: string; item_id: string }>('run_chat_open', { workspace_id: w.workspace_id, skill: w.skill, inputs: w.inputs_used, chat_id: w.chat_id })
/** Schedule or Run from list: a guided conversation in the workflow's chat. No model is asked. A schedule may name no workflow. */
export const openGuide = (g: { kind: 'schedule' | 'list'; workspace_id?: string; skill?: string; chat_id?: string; answers?: object }) =>
  cmd<{ chat_id: string; item_id: string }>('run_chat_open', g)

/** The person's answers so far, kept on the conversation's card on this computer. */
export const saveGuide = (g: { chat_id: string; card_id: string; state: 'open' | 'running' | 'done' | 'closed'; answers: object; workflow?: { workspace_id: string; skill: string }; result?: string }) =>
  cmd<{ item: ThreadItem | null }>('run_guide_save', g)
export const runChatInfo = () => cmd<{ goes_to: string; local: string }>('run_chat_info')

/** A proposal: running waits for the person's button, or their "auto approve" switch. */
export const runChat = (message: string, chatId?: string, files?: string[]) =>
  cmd<{ reply: ChatReply; goes_to: string; item_id?: string | null }>('run_chat', { message, chat_id: chatId, files })

/** Sends the files to the AI. Only on the person's press or their switch. */
export const readChatFiles = (w: { workspace_id: string; skill: string }, files: string[]) =>
  cmd<{ values: Record<string, string> }>('run_files_read', { workspace_id: w.workspace_id, skill: w.skill, files })

const AUTO_KEY = 'conxa.chat.autoApprove'
/** On unless the person turned it off. */
export const loadAutoApprove = () => localStorage.getItem(AUTO_KEY) !== '0'
/** Sending files to the AI needs the person's own act, so the default alone never does it. */
export const choseAutoApprove = () => localStorage.getItem(AUTO_KEY) === '1'
export const saveAutoApprove = (on: boolean) => localStorage.setItem(AUTO_KEY, on ? '1' : '0')

export const scheduleMyWorkflow = (w: MyWorkflow, inputs: Record<string, string>, cron: string) =>
  cmd<{ when: string; problem?: string }>('my_workflow_schedule', { workspace_id: w.workspace_id, skill: w.skill, inputs, cron })

export type MySchedule = { id: string; name: string; when: string; next_run_at: string | null; last: string | null; enabled: boolean; waiting_since?: string | null; uses?: string[]; reason?: string | null }

export const mySchedules = () => cmd<{ schedules: MySchedule[] }>('my_schedules')

export const deleteMySchedule = (id: string) => cmd<{ ok: boolean }>('my_schedule_delete', { id })

export const myWorkflowHistory = () => cmd<{ runs: MyRun[] }>('my_workflow_history')

/** A run the person wants to report. `inputs` only tells the log builder which typed values to hide; they are not in the text. */
export type ReportedRun = {
  workspace_id: string; skill: string; name: string; ok: boolean; message: string
  reason?: string; at?: number; steps?: string[]; inputs?: Record<string, string>
}
/** The run's log as text to show the person. Sends nothing. */
export const myRunReport = (run: ReportedRun) => cmd<{ log: string }>('my_run_report', run)

/** The engine's reply lists saved files and warnings as indented blocks under a heading. */
export function runBlock(message: string, heading: 'Downloaded files' | 'Warning' | 'Outputs'): string[] {
  const lines = message.split(/\r?\n/)
  const start = lines.indexOf(`${heading}:`)
  if (start < 0) return []
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => !l.startsWith('  '))
  return rest.slice(0, end < 0 ? rest.length : end).map((l) => l.trim()).filter(Boolean)
}

export type RunOutput = { name: string; value: unknown }

/** What the run read off the page: the "Outputs" block as name and value. A table or list arrives as JSON text. */
export function runOutputs(message: string): RunOutput[] {
  return runBlock(message, 'Outputs').flatMap((line) => {
    const at = line.indexOf(':')
    if (at < 1) return []
    const name = line.slice(0, at).trim()
    if (name === 'confirmed_to_continue') return []   // the person's own yes to a confirm step is not a result (BUG-07)
    const raw = line.slice(at + 1).trim()
    let value: unknown = raw
    if (/^[[{]/.test(raw)) {
      try {
        value = JSON.parse(raw)
      } catch {
        /* not JSON after all: show the text */
      }
    }
    return [{ name, value }]
  })
}
