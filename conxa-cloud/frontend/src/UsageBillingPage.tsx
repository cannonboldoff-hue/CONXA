'use client'

import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchEntitlements, fetchSubscription, type EntitlementMeter } from '@/api/productApi'
import { BillingSection } from '@/BillingPage'
import { displayPlanName, formatDate, formatUnixDate, meterPercent } from '@/billing/billingData'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { errorMessage } from '@/lib/apiBase'
import { queryKeys } from '@/lib/queryKeys'
import { cn } from '@/lib/utils'
import { UsageSection } from '@/UsagePage'

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
}

function Meter({ label, meter, sentence }: { label: string; meter?: EntitlementMeter; sentence: string }) {
  const pct = meterPercent(meter)
  const word = meter && !meter.unlimited && meter.limit ? (pct >= 100 ? 'Used up' : pct >= 80 ? 'Almost used up' : '') : ''
  return (
    <div>
      <p className="text-[11px] text-zinc-500">{label}</p>
      <div className="mt-1.5 h-1.5 rounded-full bg-white/8" aria-hidden>
        <div className={cn('h-full rounded-full', pct >= 100 ? 'bg-red-400' : pct >= 80 ? 'bg-amber-400' : 'bg-zinc-300')} style={{ width: `${meter?.unlimited ? 0 : pct}%` }} />
      </div>
      <p className="mt-2 text-sm text-zinc-200 tabular-nums">
        {sentence}
        {word ? <span className="ml-2 text-xs text-zinc-300">{word}</span> : null}
      </p>
    </div>
  )
}

function ThisPeriod() {
  const q = useQuery({ queryKey: queryKeys.entitlements, queryFn: fetchEntitlements })
  const sub = useQuery({ queryKey: queryKeys.subscription, queryFn: fetchSubscription })
  if (q.isLoading) {
    return <div className="grid gap-6 md:grid-cols-3"><Skeleton className="h-14" /><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
  }
  if (q.isError || !q.data) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-zinc-300">We could not load this period’s use.</p>
        <p className="text-xs text-zinc-500">{errorMessage(q.error)}</p>
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={() => q.refetch()}>Retry</Button>
      </div>
    )
  }
  const e = q.data
  const ai = e.meters.ai_usage_credits ?? e.meters.human_edit_tokens
  const builds = e.meters.compile_credits
  const comp = e.meters.computers
  const renews = sub.data?.subscription.current_period_end ? formatUnixDate(sub.data.subscription.current_period_end) : formatDate(e.reset_at)
  const of = (m: EntitlementMeter | undefined, noun: string, used: string) =>
    !m ? '—' : m.unlimited || m.limit == null ? `${m.used.toLocaleString()} ${noun} ${used}.` : `${m.used.toLocaleString()} of ${m.limit.toLocaleString()} ${noun} ${used}.`
  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-300">
        <span className="font-medium text-zinc-50">{displayPlanName(e.plan)}</span> plan · Renews {renews}.
      </p>
      <div className="grid gap-6 md:grid-cols-3">
        <Meter label="AI use" meter={ai} sentence={!ai ? '—' : ai.unlimited || !ai.limit ? 'AI use: no limit on your plan.' : `AI use: ${meterPercent(ai)}% of this period’s allowance.`} />
        <Meter label="Builds" meter={builds} sentence={of(builds, 'builds', 'used')} />
        {comp ? <Meter label="Computers" meter={comp} sentence={of(comp, 'computers', 'in use')} /> : null}
      </div>
    </div>
  )
}

export function UsageBillingPage() {
  // Land on the billing section when the link says #billing.
  useEffect(() => {
    if (window.location.hash === '#billing') {
      const t = setTimeout(() => jump('billing'), 400)
      return () => clearTimeout(t)
    }
  }, [])
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        title="Usage & billing"
        actions={
          <>
            <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-7" onClick={() => jump('usage')}>Usage</Button>
            <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-7" onClick={() => jump('billing')}>Billing</Button>
          </>
        }
      />
      <main className="mx-auto w-full max-w-5xl space-y-10 px-4 py-6 sm:px-6">
        <ThisPeriod />
        <section id="usage" aria-labelledby="usage-h" className="scroll-mt-4 space-y-3">
          <h2 id="usage-h" className="text-sm font-semibold text-white">Usage</h2>
          <UsageSection />
        </section>
        <section id="billing" aria-labelledby="billing-h" className="scroll-mt-4 space-y-3">
          <h2 id="billing-h" className="text-sm font-semibold text-white">Billing</h2>
          <BillingSection />
        </section>
      </main>
    </div>
  )
}
