import { cmd } from '@/lib/ipc'
import type { MyWorkflow } from '@/api/myWorkflowsApi'

/** How a file writes a date or a number. The person confirms it before any row runs. */
export type Reading = { kind: 'date'; order: 'DMY' | 'MDY' | 'YMD' } | { kind: 'number'; decimal: '.' | ','; thousands: string }
export type Readings = Record<string, Reading>

export type ListFile = {
  /** Made by Conxa from an attached folder. */
  from_folder?: boolean
  /** The spreadsheet row number of each data row. */
  lines?: (number | string)[]
  headers: string[]
  rows: number
  sample: Record<string, string>[]
  match: Record<string, string>
  matched_by: 'saved' | 'names'
  /** Per field: "saved" or "name" are sure; "similar" or "values" are a guess Conxa wants the person to look at. */
  how: Record<string, 'saved' | 'name' | 'similar' | 'values' | 'model'>
  /** Per field: why the chosen column looks wrong, in plain words. */
  warnings: Record<string, string>
  readings: Readings
  /** What tidying changed (extra spaces, capital letters in codes), with a few examples. */
  tidied: { cells: number; examples: { row: number; label: string; from: string; to: string }[] }
  /** Empty lines left out and rows that say the same thing, in plain words (UX-33). */
  notes?: string[]
  /** Which file this is: row numbers answered about another one must not be used. */
  sha: string
  /** Matched fields whose dates or numbers code cannot read for sure. */
  unclear: Record<string, 'date' | 'number'>
}
export type ListProgress = {
  batch_id: string
  total: number
  done: number
  failed: number
  failed_rows?: number[]
  skipped?: number
  /** Folder lists: left out because another list had sent the file, or because it changed. */
  before?: number
  changed?: number
  remaining: number
  unknown: number[]
  results_path: string
  stopped?: string | null
  /** The "confirm before" questions of the version that was checked. */
  confirm_goals?: string[]
}
export type ListProblem = {
  row: number
  missing: string[]
  unreadable?: string
  /** A value that is there but does not fit its field, with why in plain words. */
  invalid?: { field: string; label: string; value: string; reason: string }[]
}
export type ListStart = Partial<ListProgress> & { problems: ListProblem[]; problem_rows?: number; problem_numbers?: number[] }
/** What the person settled: rows to leave out, and values typed in place of a cell (row number -> field -> value). */
export type ListChoices = { skip_rows: number[]; overrides: Record<string, Record<string, string>> }

const target = (w: MyWorkflow, path: string) => ({ workspace_id: w.workspace_id, skill: w.skill, path })

export const listCutOff = () => cmd<{ lines: string[] }>('list_cut_off')
/** `picks`: the columns the person chose, field to column; "" means the field is not in the list. */
export const openList = (w: MyWorkflow, path: string, picks?: Record<string, string>) => cmd<ListFile>('list_open', { ...target(w, path), match: picks })

export const startList = (w: MyWorkflow, path: string, match: Record<string, string>, readings: Readings, restart: boolean, choices?: ListChoices) =>
  cmd<ListStart>('list_start', { ...target(w, path), match, readings, restart, ...choices })

/** Runs exactly one row. */
/** `approved`: the person said yes to the whole list, which answers each row's "confirm before" step. */
export const stepList = (batchId: string, logId?: string, approved?: boolean) => cmd<ListProgress>('list_step', { batch_id: batchId, log_id: logId, approved })

/** At the set time Conxa takes the newest list in the folder and runs it, even with Conxa closed. `cron` is "M H * * *" or "M H * * 1-5". */
export const scheduleList = (w: MyWorkflow, path: string, folder: string, cron: string, match: Record<string, string>, readings: Readings) =>
  cmd<{ ok: boolean; folder: string; cron: string; running: boolean }>('list_schedule', { ...target(w, path), folder, cron, match, readings })
