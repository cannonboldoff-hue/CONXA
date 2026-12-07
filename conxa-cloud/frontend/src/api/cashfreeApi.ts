import { apiFetch, json } from '@/lib/apiBase'

export type Plan = {
  annual_amount?: number
  tier: string
  name: string
  amount: number
  currency: string
  period?: string | null
  features: string[]
}

export type CreateSubscriptionResponse = {
  subscription_id: string
  session_id: string
  checkout_mode: 'sandbox' | 'production'
  plan_id: string
  amount: number
  currency: string
  tier: string
}

export type VerifySubscriptionResponse = {
  success: boolean
  pending?: boolean
}

export type CheckoutTier = 'starter' | 'company' | 'pro'

// An add-on offer is shaped identically to a subscription Plan (tier, name,
// price, features) — the backend describes both the same way, and the two
// types had drifted into byte-for-byte duplicates under different names.
export type AddonOffer = Plan

export type AddonSubscribeResponse = CreateSubscriptionResponse & { addon: string; interval: string }

export function listPlans(): Promise<{ plans: Plan[]; annual_available?: boolean }> {
  return apiFetch('/subscriptions/plans').then((r) => json<{ plans: Plan[]; annual_available?: boolean }>(r))
}

export function cancelSubscription(): Promise<{ cancelled: boolean; ends_at: number | null }> {
  return apiFetch('/subscriptions/cancel', { method: 'POST' }).then((r) =>
    json<{ cancelled: boolean; ends_at: number | null }>(r),
  )
}

export function listAddons(): Promise<{ addons: AddonOffer[] }> {
  return apiFetch('/subscriptions/addons').then((r) => json<{ addons: AddonOffer[] }>(r))
}

export function createCashfreeSubscription(
  tier: CheckoutTier,
  customer_email?: string,
  customer_phone?: string,
  interval: 'monthly' | 'annual' = 'monthly',
): Promise<CreateSubscriptionResponse> {
  return apiFetch('/subscriptions/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tier, interval, customer_email, customer_phone }),
  }).then((r) => json<CreateSubscriptionResponse>(r))
}

export function verifyCashfreeSubscription(
  subscription_id: string,
): Promise<VerifySubscriptionResponse> {
  return apiFetch('/subscriptions/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription_id }),
  }).then((r) => json<VerifySubscriptionResponse>(r))
}

export function subscribeAddon(
  addon: string,
  interval: 'monthly' | 'annual' = 'monthly',
): Promise<AddonSubscribeResponse> {
  return apiFetch('/subscriptions/addons/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ addon, interval }),
  }).then((r) => json<AddonSubscribeResponse>(r))
}

type CashfreeSdk = (options: { mode: string }) => {
  subscriptionsCheckout: (options: { subsSessionId: string; redirectTarget: string }) => Promise<{ error?: { message?: string } }>
}

/** Cashfree opens subscription checkout only through its own browser script. */
export async function openCashfreeCheckout(order: CreateSubscriptionResponse): Promise<void> {
  const w = window as typeof window & { Cashfree?: CashfreeSdk }
  if (!w.Cashfree) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js'
      script.onload = () => resolve()
      script.onerror = () => {
        script.remove()
        reject(new Error('cashfree_script_failed'))
      }
      document.head.appendChild(script)
    })
  }
  const result = await w.Cashfree!({ mode: order.checkout_mode }).subscriptionsCheckout({
    subsSessionId: order.session_id,
    redirectTarget: '_self',
  })
  if (result?.error) throw new Error(result.error.message ?? 'cashfree_checkout_failed')
}
