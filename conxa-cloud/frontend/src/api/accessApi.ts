import { apiFetch, json } from '@/lib/apiBase'

export type Perm = 'view' | 'create' | 'edit' | 'submit' | 'run'
export const PERMS: { key: Perm; label: string }[] = [
  { key: 'view', label: 'See' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'submit', label: 'Send for approval' },
  { key: 'run', label: 'Run' },
]

export type Roles = { builder: boolean; execute: boolean; agent: boolean }

export type Person = {
  email: string
  name: string
  roles: Roles
  status: 'invited' | 'active' | 'revoked'
  ai_monthly_limit: number | null
  org_admin: boolean
  groups: Record<string, Perm[]>
  devices: number
  invite_sent?: boolean
}

export type SeatUse = { used: number; limit: number | null }

export type WorkspaceSettings = {
  require_agent_sign_in?: boolean
  channel_limits?: Record<string, number | null>
}

export type PeopleResponse = {
  people: Person[]
  seats: { builder: SeatUse; execute: SeatUse }
  settings: WorkspaceSettings
}

const send = <T>(path: string, method: string, body?: unknown): Promise<T> =>
  apiFetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => json<T>(r))

const get = <T>(path: string) => apiFetch(path).then((r) => json<T>(r))
const e = encodeURIComponent

export const fetchPeople = () => get<PeopleResponse>('/people')
export const invitePerson = (body: { email: string; name?: string; roles: Partial<Roles> }) =>
  send<Person>('/people', 'POST', body)
export const updatePerson = (email: string, body: { roles?: Roles; ai_monthly_limit?: number | null }) =>
  send<Person>(`/people/${e(email)}`, 'PATCH', body)
export const revokePerson = (email: string) => send<Person>(`/people/${e(email)}/revoke`, 'POST')
export const reinvitePerson = (email: string) => send<Person>(`/people/${e(email)}/reinvite`, 'POST')
export const reassignPerson = (email: string, to_email: string) =>
  send<Person>(`/people/${e(email)}/reassign`, 'POST', { to_email })
export const fetchDevices = (email: string) =>
  get<{ devices: { token_id: string; device_name: string; last_seen: number }[] }>(`/people/${e(email)}/devices`)
export const removeDevice = (email: string, tokenId: string) =>
  send(`/people/${e(email)}/devices/${e(tokenId)}`, 'DELETE')

export const fetchGroupAccess = (groupId: string) =>
  get<{ members: Record<string, Perm[]> }>(`/groups/${e(groupId)}/access`)
export const saveGroupAccess = (groupId: string, members: Record<string, Perm[]>) =>
  send<{ members: Record<string, Perm[]> }>(`/groups/${e(groupId)}/access`, 'PUT', { members })

export type DeleteImpact = {
  group: { group_id: string; group_name: string; status: string }
  workflows: { skill_slug: string; workflow_name: string; live_version: string | null; pending_versions: string[] }[]
  released_count: number
  pending_count: number
  people: { email: string; permissions: Perm[] }[]
  installs_affected: number
  state_hash: string
}

export const fetchDeleteImpact = (groupId: string) => get<DeleteImpact>(`/groups/${e(groupId)}/delete-impact`)
export const deleteGroup = (groupId: string, confirm_name: string, state_hash: string) =>
  send(`/groups/${e(groupId)}`, 'DELETE', { confirm_name, state_hash })
export const restoreGroup = (groupId: string) => send(`/groups/${e(groupId)}/restore`, 'POST')

export type Approvals = {
  total: number
  groups: { group_id: string; group_name: string; pending_name: string; is_rename: boolean }[]
  versions: {
    skill_slug: string
    workflow_name: string
    version: string
    group_id: string
    group_name: string
    group_status: string
    submitted_by: string
    release_notes: string
    tests_passed: boolean
    is_revision: boolean
    live_version: string | null
  }[]
}

export const fetchApprovals = () => get<Approvals>('/approvals')
export const decideGroup = (groupId: string, decision: 'approve' | 'reject', reason = '') =>
  send(`/approvals/groups/${e(groupId)}`, 'POST', { decision, reason })
export const rejectVersion = (skillSlug: string, version: string, reason: string) =>
  send(`/workflows/v2/releases/${e(version)}/reject?skill_slug=${e(skillSlug)}`, 'POST', { reason })

export type Breakdown = { period: string; by: string; rows: { key: string; tokens: number }[] }
export const fetchBreakdown = (by: 'user' | 'group' | 'workflow' | 'channel') =>
  get<Breakdown>(`/usage/breakdown?by=${by}`)

type CompilePart = { calls: number; input_tokens: number; output_tokens: number; seconds?: number }
export type CompileUsage = {
  compile_id: string
  workflow_id?: string
  who?: string
  started_at: number
  video?: CompilePart
  multimodal?: CompilePart
  text?: CompilePart
  est_cost_usd: number
  includes_estimates?: boolean
}
export const fetchCompiles = () => get<{ compiles: CompileUsage[] }>('/usage/compiles')

export const saveAccessSettings = (body: WorkspaceSettings) => send<WorkspaceSettings>('/access/settings', 'PUT', body)

export type Storage = {
  enabled: boolean
  sync_mode: 'conxa' | 'local' | 'customer_bucket'
  bucket_allowed: boolean
  endpoint: string
  region: string
  bucket: string
  prefix: string
  access_key: string
  has_secret: boolean
}
export const fetchStorage = () => get<Storage>('/access/storage')
export const saveStorage = (body: Partial<Storage> & { secret_key?: string }) =>
  send<Storage>('/access/storage', 'PUT', body)
export const testStorage = () => send<{ ok: boolean; detail: string }>('/access/storage/test', 'POST')

export const fetchPendingDevice = (userCode: string) =>
  get<{ user_code: string; device_name: string; company: string }>(`/agent-auth/pending?user_code=${e(userCode)}`)
export const approveDevice = (user_code: string) => send('/agent-auth/approve', 'POST', { user_code })
