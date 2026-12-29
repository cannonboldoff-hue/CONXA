import { apiFetch, json } from '@/lib/apiBase'
import type { EntitlementMeter } from '@/api/productApi'

// Contracts C-1..C-22 of docs/archive/MDs/Cloud-Dashboard-UIUX-Plan.md section 3. Field names are the contract.

export type Range = '7d' | '30d' | '90d'
export type HealthWord = 'healthy' | 'slipping' | 'failing' | 'no_runs'
export type GroupWord = 'healthy' | 'needs_you' | 'failing'
export type Trigger = 'manual' | 'chat' | 'scheduled' | 'list'
export type FailureType =
  | 'element_moved' | 'popup' | 'sign_in' | 'wrong_tab' | 'slow_or_unreachable' | 'layout' | 'unconfirmed'
  | 'input' | 'ambiguous' | 'not_found' | 'file_not_downloaded' | 'unanswered' | 'human_check'
  | 'stopped_by_person' | 'stopped_safely' | 'website_fault' | 'unknown'

const send = <T>(path: string, method: string, body?: unknown): Promise<T> =>
  apiFetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => json<T>(r))
const get = <T>(path: string) => apiFetch(path).then((r) => json<T>(r))
const e = encodeURIComponent
const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

// ---- C-1 fleet health
export type RunCounts = { runs: number; worked: number; needed_person: number; failed: number }
export type FleetHealth = RunCounts & {
  state: 'all_good' | 'needs_you' | 'trouble'
  previous: RunCounts
  series: ({ t: number } & RunCounts)[]
  computers_online: number
  computers_total: number
  judged: boolean
}
export const fetchFleetHealth = (range: Range) => get<FleetHealth>(`/dashboard/fleet${qs({ range })}`)

// ---- C-2 attention
export type AttentionItem = {
  id: string
  kind: 'ai_fix_waiting' | 'workflow_failing' | 'run_waiting' | 'release_waiting' | 'sign_in_expired' | 'success_below_target' | 'wrong_action'
  severity: 1 | 2 | 3 | 4 | 5
  workflow: { skill_slug: string; name: string } | null
  group: { group_id: string; name: string } | null
  person: { email: string; name: string } | null
  since: number
  count?: number
  fix_id?: string
  version?: string
  origin?: 'popup_answer'
  people?: number
  run_id?: string
  app_name?: string
}
export type Attention = { items: AttentionItem[]; counts: { fixes_waiting: number; releases_waiting: number } }
/** `countsOnly` is the cheap poll for the sidebar badges: no items, only the counts. */
export const fetchAttention = (countsOnly = false) => get<Attention>(`/dashboard/attention${countsOnly ? '?counts_only=1' : ''}`)

// ---- C-3 / C-4 fixes
export type Fix = {
  fix_id: string
  skill_slug: string
  workflow_name: string
  group_id: string
  group_name: string
  version: string
  base_version: string
  created_at: number
  allowed_by: { email: string; name: string }
  failure_run_id: string | null
  words: { what_broke: string; why: string; how_fixed: string }
  steps_changed: number
  computers: number
  held: { worked: number; runs: number } | null
  outcome: 'waiting' | 'deployed' | 'rejected' | 'rolled_back'
  decided_at: number | null
  decided_by: string | null
  can_undo: boolean
  technical: {
    first_step: number
    last_step: number
    model: string
    ai_source: string
    failure_type: FailureType | null
    failure_code: string | null
    failure_step_index: number | null
  }
}
export type FixList = { fixes: Fix[]; totals?: { fixes: number; held: number; rolled_back: number } }
export const fetchFixes = (f: { status: 'waiting' | 'history'; workflow?: string; group?: string; outcome?: string }) =>
  get<FixList>(`/fixes${qs(f)}`)
export const fetchFix = (fixId: string) => get<Fix>(`/fixes/${e(fixId)}`)
const fixAction = (fixId: string, action: 'deploy' | 'undo' | 'reject' | 'snooze', reason = '') =>
  send<Fix>(`/fixes/${e(fixId)}/${action}`, 'POST', { reason })
export const deployFix = (fixId: string, reason: string) => fixAction(fixId, 'deploy', reason)
export const undoFix = (fixId: string, reason = '') => fixAction(fixId, 'undo', reason)
export const rejectFix = (fixId: string, reason: string) => fixAction(fixId, 'reject', reason)
export const snoozeFix = (fixId: string) => fixAction(fixId, 'snooze')

// ---- C-5 / C-6 summaries
export type GroupSummary = {
  group_id: string
  name: string
  status: 'active' | 'deleted'
  word: GroupWord
  needs_you: number
  workflows: number
  people: number
}
export const fetchGroupsSummary = (range: Range) =>
  get<{ groups: GroupSummary[] }>(`/groups/summary${qs({ range })}`)

export type WorkflowRow = {
  skill_slug: string
  name: string
  group_id: string
  company: string
  word: HealthWord
  runs: number
  worked: number
  needed_person: number
  failed: number
  last_run_at: number | null
  waiting_release: string | null
  fix_waiting: string | null
  current_version: string | null
  archived: boolean
  computers: number
  computers_on_version?: number
  people: number
}
export const fetchWorkflowsSummary = (range: Range, group?: string) =>
  get<{ rows: WorkflowRow[] }>(`/workflows/summary${qs({ group, range })}`)

// ---- C-7 honest numbers (extension of the tracking workflow answer)
export type HonestNumbers = {
  worked_unchanged_rate: number | null
  /** null = not measured yet. */
  wrong_actions: number | null
  time_to_fix_ms: number | null
  fix_held_rate: number | null
  by_kind: { kind: FailureType; rules: number; ai: number; person: number }[]
  older_runs_unrecorded: boolean
}

// ---- C-8 runs
export type RunResult = 'worked' | 'needed_person' | 'failed' | 'running' | 'no_finish'
export type RunRow = {
  run_id: string
  at: number
  person: { email: string; name: string } | null
  computer: string | null
  /** Always null today: runs do not carry how they started. */
  trigger: Trigger | null
  result: RunResult
  stopped_at_step: { index: number; name: string } | null
  failure_type: FailureType | null
}
export const fetchWorkflowRuns = (
  skillSlug: string,
  f: { range?: Range; result?: string; person?: string; trigger?: string; cursor?: string | null },
) => get<{ runs: RunRow[]; next_cursor: string | null }>(`/workflows/${e(skillSlug)}/runs${qs(f)}`)

// ---- C-9 release version extension
export type VersionOrigin = {
  origin: 'recorded' | 'edited' | 'ai_fix'
  made_by: { email: string; name: string } | null
  fix_id: string | null
}

// ---- C-10..C-13 people and access
export type PersonV2 = {
  email: string
  first_name: string
  last_name: string
  status: 'invited' | 'active'
  is_admin: boolean
  run_groups: string[]
  build_groups: string[]
  last_seen: number | null
  invited_at: number | null
}
export const fetchPeopleV2 = (status?: 'invited' | 'active') =>
  get<{ people: PersonV2[] }>(`/people${qs({ status })}`)
export type AddPersonBody = {
  email: string
  first_name: string
  last_name: string
  run_groups: string[]
  build_groups: string[]
  confirm_text: string
  admin?: boolean
}
export const addPerson = (body: AddPersonBody) =>
  send<PersonV2 & { invite_sent: boolean }>('/people', 'POST', body)
export const makeAdmin = (email: string, confirm_text: string) =>
  send<PersonV2>(`/people/${e(email)}/make-admin`, 'POST', { confirm_text })
export const removeAdmin = (
  email: string,
  body: { run_groups: string[]; build_groups: string[]; confirm_text: string },
) => send<PersonV2>(`/people/${e(email)}/remove-admin`, 'POST', body)
export const changePersonAccess = (
  email: string,
  body: { run_groups: string[]; build_groups: string[]; confirm_text: string },
) => send<PersonV2>(`/people/${e(email)}`, 'PATCH', body)
export const removePerson = (email: string, confirm_text: string) =>
  send<PersonV2>(`/people/${e(email)}/revoke`, 'POST', { confirm_text })
export const resendInvitation = (email: string) => send<PersonV2>(`/people/${e(email)}/reinvite`, 'POST')

export type GroupMember = { email: string; name: string; role: 'run' | 'build'; last_run_at: number | null }
export const fetchGroupMembers = (groupId: string) =>
  get<{ members: GroupMember[] }>(`/groups/${e(groupId)}/access`)
export const setGroupMember = (groupId: string, email: string, role: 'run' | 'build' | 'none', confirm_text: string) =>
  send<{ members: GroupMember[] }>(`/groups/${e(groupId)}/access/${e(email)}`, 'PUT', { role, confirm_text })

// ---- C-14 computers
export type ComputerRow = {
  computer_id: string
  name: string
  person: { email: string; name: string } | null
  app_version: string
  last_seen: number
  online: boolean
  status: 'active' | 'stale' | 'signed_out'
}
export type Computers = { computers: ComputerRow[]; used: number; limit: number | null }
export const fetchComputers = () => get<Computers>('/computers')
export const signOutComputer = (id: string) => send<ComputerRow>(`/computers/${e(id)}/sign-out`, 'POST')

// ---- C-15 entitlements: meters.computers replaces meters.seats
export type ComputersMeter = EntitlementMeter

// ---- C-16 impact
export type Impact = {
  currency: string
  hourly_rate: number
  hours_saved: number
  value_amount: number
  runs_worked: number
  hours_per_day: number
  monthly: { month: string; hours: number; value: number }[]
  by_group: { group_id: string; name: string; hours: number; value: number }[]
  by_workflow: {
    skill_slug: string
    group_id: string
    name: string
    minutes_by_hand: number
    runs_worked: number
    hours: number
    value: number
  }[]
  excluded: { skill_slug: string; group_id: string; name: string; runs_worked?: number }[]
  /** Runs that worked but had no by-hand time set, so they add no hours (UX-32). */
  runs_uncounted?: number
}
export const fetchImpact = (range: Range) => get<Impact>(`/impact${qs({ range })}`)

// ---- C-17 groups
export const createGroup = (name: string) => send<{ group_id: string; name: string }>('/groups', 'POST', { name })
export const renameGroup = (groupId: string, name: string) =>
  send<{ group_id: string; name: string }>(`/groups/${e(groupId)}`, 'PATCH', { name })

// ---- C-19 / C-20 profile
export type Profile = { phone: string; position: string } | null
export type Position = 'owner' | 'director' | 'finance_head' | 'manager' | 'it_ops' | 'other'
export type OnboardingBody = {
  company_name: string
  first_name: string
  last_name: string
  phone: string
  position: Position
  position_other?: string
}
export const submitOnboarding = (body: OnboardingBody) =>
  send<{ org_id: string; workspace_id: string }>('/onboarding', 'POST', body)

// ---- C-21 alerts
export type AlertSettings = { scheduled_stop_email: boolean; share_failure_shape: boolean }
export const fetchAlerts = () => get<AlertSettings>('/workspace/ai/alerts')
export const saveAlerts = (body: AlertSettings) => send<AlertSettings>('/workspace/ai/alerts', 'PUT', body)
