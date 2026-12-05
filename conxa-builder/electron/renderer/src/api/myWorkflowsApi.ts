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

export const runMyWorkflow = (w: MyWorkflow, inputs: Record<string, string>) =>
  cmd<{ ok: boolean; message: string }>('my_workflow_run', { workspace_id: w.workspace_id, skill: w.skill, inputs })

export type MyRun = { at: number; workspace_id: string; skill: string; name: string; ok: boolean; message: string; duration_ms: number }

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
