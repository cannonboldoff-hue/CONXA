import { cmd } from '@/lib/ipc'
import type { MyWorkflow } from '@/api/myWorkflowsApi'

export type ListFile = {
  headers: string[]
  rows: number
  sample: Record<string, string>[]
  match: Record<string, string>
  matched_by: 'saved' | 'names'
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
export type ListStart = Partial<ListProgress> & { problems: { row: number; missing: string[] }[]; problem_rows?: number }

const target = (w: MyWorkflow, path: string) => ({ workspace_id: w.workspace_id, skill: w.skill, path })

export const openList = (w: MyWorkflow, path: string) => cmd<ListFile>('list_open', target(w, path))

/** Sends the column names and the first three rows to the Running AI. */
export const suggestColumns = (w: MyWorkflow, path: string) => cmd<{ match: Record<string, string> }>('list_suggest', target(w, path))

export const startList = (w: MyWorkflow, path: string, match: Record<string, string>, restart: boolean) =>
  cmd<ListStart>('list_start', { ...target(w, path), match, restart })

/** Runs exactly one row. */
export const stepList = (batchId: string) => cmd<ListProgress>('list_step', { batch_id: batchId })
