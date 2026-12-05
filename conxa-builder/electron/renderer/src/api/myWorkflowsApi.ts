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
