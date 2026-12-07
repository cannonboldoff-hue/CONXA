import { cmd } from '@/lib/ipc'

export type EntitlementMeterKey =
  | 'computers'
  | 'compile_credits'
  // "human_edit_tokens" is the legacy wire name, kept for as long as the
  // backend dual-emits it; "ai_usage_credits" is the canonical name.
  | 'human_edit_tokens'
  | 'ai_usage_credits'

export interface EntitlementMeter {
  used: number
  limit: number | null
  remaining: number | null
  unlimited: boolean
}

export interface EntitlementResponse {
  workspace_id?: string
  plan?: string
  trial_ends_at?: string | number | null
  period?: string
  reset_at?: string
  meters?: Partial<Record<EntitlementMeterKey, EntitlementMeter>>
  entitlements_unavailable?: boolean
  error?: { code?: string; message?: string }
}

// The names people see; the stored keys stay free/starter/pro (the dashboard uses the same map).
const PLAN_NAMES: Record<string, string> = { free: 'Trial', basic: 'Team', starter: 'Team', pro: 'Business', enterprise: 'Enterprise' }

export function planName(plan?: string): string {
  return plan ? (PLAN_NAMES[plan.toLowerCase()] ?? plan) : ''
}

export async function fetchEntitlements(): Promise<EntitlementResponse> {
  const response = await cmd<EntitlementResponse>('get_usage', {})
  if (response?.meters) return response
  const nested = (response as { entitlements?: EntitlementResponse } | null)?.entitlements
  if (nested?.meters) return nested
  return response ?? {}
}

export interface MyUsage {
  reset_at?: string
  builds_used: number
  ai_credits_used: number
}

export const fetchMyUsage = () => cmd<MyUsage>('my_usage')

export interface MyImpact {
  runs: number
  saved_seconds: number
  top: { name: string; runs: number; saved_seconds: number }[]
}

export const fetchMyImpact = () => cmd<MyImpact>('my_impact')
