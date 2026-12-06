import { cmd } from '@/lib/ipc'
import type { MyWorkflow } from '@/api/myWorkflowsApi'

/** How a file writes a date or a number. The person confirms it before any row runs. */
export type Reading = { kind: 'date'; order: 'DMY' | 'MDY' | 'YMD' } | { kind: 'number'; decimal: '.' | ','; thousands: string }
export type Readings = Record<string, Reading>

export type ListFile = {
  headers: string[]
  rows: number
  sample: Record<string, string>[]
  match: Record<string, string>
  matched_by: 'saved' | 'names'
  readings: Readings
}
export type ListProgress = {
  batch_id: string
  total: number
  done: number
  failed: number
  remaining: number
  unknown: number[]
  results_path: string
  stopped?: string | null
}
export type ListStart = Partial<ListProgress> & { problems: { row: number; missing: string[]; unreadable?: string }[]; problem_rows?: number }

const target = (w: MyWorkflow, path: string) => ({ workspace_id: w.workspace_id, skill: w.skill, path })

export const openList = (w: MyWorkflow, path: string) => cmd<ListFile>('list_open', target(w, path))

/** Sends the column names and the first three rows to the Running AI. */
export const suggestColumns = (w: MyWorkflow, path: string) => cmd<{ match: Record<string, string>; readings: Readings }>('list_suggest', target(w, path))

export const startList = (w: MyWorkflow, path: string, match: Record<string, string>, readings: Readings, restart: boolean) =>
  cmd<ListStart>('list_start', { ...target(w, path), match, readings, restart })

/** Runs exactly one row. */
export const stepList = (batchId: string, logId?: string) => cmd<ListProgress>('list_step', { batch_id: batchId, log_id: logId })

/** At the set time Conxa takes the newest list in the folder and runs it, even with Conxa closed. `cron` is "M H * * *" or "M H * * 1-5". */
export const scheduleList = (w: MyWorkflow, path: string, folder: string, cron: string, match: Record<string, string>, readings: Readings) =>
  cmd<{ ok: boolean; folder: string; cron: string; running: boolean }>('list_schedule', { ...target(w, path), folder, cron, match, readings })
