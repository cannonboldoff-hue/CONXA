import { cmd } from '@/lib/ipc'

export type Me = {
  status: 'active' | 'invited' | 'revoked' | 'none'
  roles: { builder: boolean; runner: boolean }
  is_admin: boolean
  email?: string
  first_name?: string
  last_name?: string
  workspace_name?: string
  all_groups: boolean
  groups: Record<string, string[]>
  can_chat: boolean
  can_build: boolean
  build_group_ids: string[]
}

export type Submission = {
  skill_slug: string
  latest_version: string
  latest_status: 'ready' | 'published' | 'rejected' | 'withdrawn' | 'superseded' | 'pending'
  reason: string
  live_version: string | null
}

export type SyncConflict = { bundle_id: string; name: string; changed: string[] }

export type SyncResult = {
  state: 'done' | 'offline' | 'off' | 'busy'
  /** Epoch ms of the last finished sync (state 'done'). */
  last_at?: number
  downloaded?: number
  uploaded?: number
  conflicts?: SyncConflict[]
  failed?: { bundle_id: string; error: string }[]
  /** Workflows whose name is already taken in the company: the person must rename one. */
  name_clash?: string[]
}

export const accessMe = () => cmd<{ me: Me }>('access_me').then((r) => r.me)
export const mySubmissions = () => cmd<{ workflows: Record<string, Submission> }>('my_submissions')
export type BugAttachment = { filename: string; content_type: string; content_base64: string }
export const reportBug = (body: { description: string; contact_email: string; attachments: BugAttachment[]; workflow_id?: string }) =>
  cmd('report_bug', body)
export const polishBugReport = (body: { description: string; workflow_id?: string }) =>
  cmd<{ description: string }>('polish_bug_report', body)
export const syncNow = () => cmd<SyncResult>('sync_now')
export const syncResolve = (bundle_id: string, keep: 'mine' | 'theirs') => cmd('sync_resolve', { bundle_id, keep })

/** True when this person may send a workflow for approval somewhere. The server checks the group. */
export function maySubmit(me: Me | undefined): boolean {
  return !me || me.is_admin || me.roles.builder
}
