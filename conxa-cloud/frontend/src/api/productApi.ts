import { apiFetch, json } from '@/lib/apiBase'

export type Workspace = {
  id: string
  slug: string
  name: string
  role: string
}

export type ProxyIdentityStatus =
  | 'trusted'
  | 'backend_secret_missing'
  | 'proxy_secret_missing'
  | 'proxy_secret_mismatch'
  | 'proxy_user_missing'
  | 'proxy_subject_mismatch'

export type MeResponse = {
  user: {
    id: string
    email?: string | null
    name?: string | null
    auth_provider: string
  }
  workspace: Workspace
  auth_required: boolean
  identity_source?: 'trusted_proxy' | 'clerk_jwt' | 'local'
  proxy_identity_trusted?: boolean
  proxy_identity_status?: ProxyIdentityStatus
}

export type EntitlementMeterKey =
  | 'seats'
  | 'skill_pack_slots'
  | 'execute_seats'
  | 'compile_credits'
  // "human_edit_tokens" is the legacy wire name, kept for as long as the
  // backend dual-emits it; "ai_usage_credits" is the canonical name.
  | 'human_edit_tokens'
  | 'ai_usage_credits'

export type EntitlementMeter = {
  used: number
  limit: number | null
  remaining: number | null
  unlimited: boolean
}

export type EntitlementsResponse = {
  workspace_id: string
  plan: string
  period: string
  reset_at: string
  trial_ends_at?: string | null
  trial_expired?: boolean
  wallet?: { compile_credits: number; human_edit_tokens: number; ai_usage_credits: number }
  meters: Record<EntitlementMeterKey, EntitlementMeter>
}

export type SubscriptionResponse = {
  subscription: {
    plan: string
    status: string
    customer_id?: string | null
    subscription_id?: string | null
    current_period_end?: number | null
    cancel_at_period_end?: boolean
  }
}

export type AuditEvent = {
  actor?: string
  id: string
  workspace_id: string
  user_id: string
  action: string
  resource_type: string
  resource_id?: string | null
  metadata: Record<string, unknown>
  created_at: number
}

export function fetchMe(): Promise<MeResponse> {
  return apiFetch('/me').then((r) => json<MeResponse>(r))
}

export function fetchEntitlements(): Promise<EntitlementsResponse> {
  return apiFetch('/entitlements/current').then((r) => json<EntitlementsResponse>(r))
}

export function fetchSubscription(): Promise<SubscriptionResponse> {
  return apiFetch('/billing/subscription').then((r) => json<SubscriptionResponse>(r))
}

export function setInstallerDomain(domain: string): Promise<{ domain: string }> {
  return apiFetch('/entitlements/installer-domain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domain }),
  }).then((r) => json<{ domain: string }>(r))
}

export function fetchAuditEvents(limit = 100): Promise<{ audit_events: AuditEvent[] }> {
  return apiFetch(`/audit-events?limit=${limit}`).then((r) => json<{ audit_events: AuditEvent[] }>(r))
}

export type MachineDevice = {
  workspace_id: string
  machine_hash: string
  last_ip?: string
  first_seen: string
  last_seen: string
  revoked?: boolean
}

export function fetchMachines(): Promise<{ machines: MachineDevice[] }> {
  return apiFetch('/entitlements/machines').then((r) => json<{ machines: MachineDevice[] }>(r))
}

export function revokeMachine(machineHash: string): Promise<{ machine_hash: string; revoked: boolean }> {
  return apiFetch('/entitlements/machines/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ machine_hash: machineHash }),
  }).then((r) => json<{ machine_hash: string; revoked: boolean }>(r))
}

export type ExecuteGrantStatus = 'pending' | 'claimed' | 'revoked'

export type ExecuteGrant = {
  grant_id: string
  workspace_id: string
  email: string
  status: ExecuteGrantStatus
  granted_at: string
  granted_by: string
  claimed_at?: string | null
  claimed_user_id?: string | null
  revoked_at?: string | null
  revoked_by?: string | null
}

export function fetchExecuteGrants(): Promise<{ grants: ExecuteGrant[] }> {
  return apiFetch('/entitlements/execute-grants').then((r) => json<{ grants: ExecuteGrant[] }>(r))
}

export function createExecuteGrant(email: string): Promise<ExecuteGrant> {
  return apiFetch('/entitlements/execute-grants', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  }).then((r) => json<ExecuteGrant>(r))
}

export function revokeExecuteGrant(grantId: string): Promise<{ grant_id: string; revoked: boolean }> {
  return apiFetch('/entitlements/execute-grants/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_id: grantId }),
  }).then((r) => json<{ grant_id: string; revoked: boolean }>(r))
}

export type ByokKeyStatus = {
  configured: boolean
  provider?: string | null
  endpoint?: string | null
  deployment?: string | null
  api_version?: string | null
}

export type SetByokKeyBody = {
  endpoint: string
  deployment: string
  api_version?: string
  api_key: string
}

export function fetchLlmKey(): Promise<ByokKeyStatus> {
  return apiFetch('/workspace/llm-key').then((r) => json<ByokKeyStatus>(r))
}

export function setLlmKey(body: SetByokKeyBody): Promise<ByokKeyStatus> {
  return apiFetch('/workspace/llm-key', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => json<ByokKeyStatus>(r))
}

export function deleteLlmKey(): Promise<{ deleted: boolean }> {
  return apiFetch('/workspace/llm-key', { method: 'DELETE' }).then((r) => json<{ deleted: boolean }>(r))
}
