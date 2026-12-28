import { useQuery } from '@tanstack/react-query'
import { PencilLine, Monitor, Zap, type LucideIcon } from 'lucide-react'
import { fetchEntitlements, planName, type EntitlementMeter, type EntitlementMeterKey } from '@/api/usageApi'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

const LABELS: Record<EntitlementMeterKey, string> = {
  computers: 'Computers',
  compile_credits: 'Builds',
  // "human_edit_tokens" is the legacy wire name — kept only for as long as
  // the backend dual-emits it; both are shown as "AI credits".
  human_edit_tokens: 'AI credits',
  ai_usage_credits: 'AI credits',
}

const ICONS: Record<EntitlementMeterKey, LucideIcon> = {
  computers: Monitor,
  compile_credits: Zap,
  human_edit_tokens: PencilLine,
  ai_usage_credits: PencilLine,
}

function formatCount(value: number | null | undefined, key: EntitlementMeterKey) {
  if (value == null) return 'Unlimited'
  if ((key === 'human_edit_tokens' || key === 'ai_usage_credits') && value >= 1_000_000)
    return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`
  return new Intl.NumberFormat().format(value)
}

/** Percentage of the allowance consumed. 0 for unlimited/unmetered. */
function usedPct(meter: EntitlementMeter) {
  if (meter.unlimited || !meter.limit) return 0
  return Math.min(100, Math.round(((meter.used ?? 0) / meter.limit) * 100))
}

/** Clay is reserved for the current primary action (DESIGN.md — The One Accent
 * Rule), so a usage bar never uses it: neutral while healthy, then the status
 * amber/red vocabulary once the balance actually needs attention. */
function barColor(pct: number) {
  if (pct >= 90) return 'bg-status-error'
  if (pct >= 75) return 'bg-status-warn'
  return 'bg-zinc-400'
}

// Computers in use are a headcount, not an allowance running out: "1 of 1" is not an error (BUG-002).
const isCount = (key: EntitlementMeterKey) => key === 'computers'

function formatResetDate(resetAt: string | undefined) {
  if (!resetAt) return null
  const d = new Date(resetAt)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/**
 * Compact toolbar pill for a single entitlement meter — icon + label +
 * used/limit, with a thin usage bar once the meter is actually metered, and
 * full detail on hover. Sits in a page toolbar; must render inside a
 * TooltipProvider. Renders nothing if the meter is unavailable.
 */
export function MeterBadge({ meterKey, className }: { meterKey: EntitlementMeterKey; className?: string }) {
  const key = meterKey
  const Icon = ICONS[key]
  const usageQ = useQuery({
    queryKey: ['entitlements'],
    queryFn: fetchEntitlements,
    staleTime: 30_000,
    retry: 1,
  })

  if (usageQ.isLoading) {
    return <div className={cn('hidden h-8 w-36 animate-pulse rounded-md border border-white/8 bg-white/[0.03] sm:block', className)} />
  }

  const meter = usageQ.data?.meters?.[key]
  if (!meter || usageQ.isError || usageQ.data?.entitlements_unavailable) return null

  const used = meter.used ?? 0
  const unlimited = meter.unlimited || meter.limit == null
  const pct = usedPct(meter)
  const valueText = unlimited ? 'Unlimited' : `${formatCount(meter.remaining, key)} left`
  const detailText = unlimited ? `${formatCount(used, key)} used` : `${formatCount(used, key)} of ${formatCount(meter.limit, key)} used`

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role="status"
          aria-label={`${LABELS[key]}: ${valueText}`}
          className={cn(
            'hidden h-8 cursor-default items-center gap-2 rounded-md border border-white/8 bg-white/[0.03] px-2.5 sm:flex',
            className,
          )}
        >
          <Icon className="size-3.5 shrink-0 text-zinc-500" aria-hidden />
          <span className="text-[11px] font-medium text-zinc-500">{LABELS[key]}</span>
          <span className={cn('text-[11px] font-semibold tabular-nums', pct >= 90 && !unlimited && !isCount(key) ? 'text-status-error' : 'text-zinc-200')}>
            {valueText}
          </span>
          {!unlimited && (
            <span className="h-1 w-10 overflow-hidden rounded-full bg-white/10">
              <span className={cn('block h-full rounded-full', barColor(isCount(key) ? 0 : pct))} style={{ width: `${pct}%` }} />
            </span>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <div className="space-y-0.5">
          <p className="font-medium text-zinc-100">{LABELS[key]}</p>
          <p className="text-zinc-300">{detailText}</p>
          {usageQ.data?.reset_at || usageQ.data?.plan ? (
            <p className="text-zinc-500">
              {[formatResetDate(usageQ.data?.reset_at) ? `Resets ${formatResetDate(usageQ.data?.reset_at)}` : null, usageQ.data?.plan ? `${planName(usageQ.data.plan)} plan` : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * The Compile + AI Usage Credits pair, shown in the toolbar of the Workflows
 * and Group pages. These are the two metered resources the product bills on,
 * so they travel together and always in this order.
 */
export function UsageCards({ className }: { className?: string }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <MeterBadge meterKey="compile_credits" />
      <MeterBadge meterKey="ai_usage_credits" />
    </div>
  )
}

/** Back-compat wrapper — the AI Usage Credits badge used across the editor toolbar. */
export function HumanEditPoolBadge({ className }: { className?: string }) {
  return <MeterBadge meterKey="ai_usage_credits" className={className} />
}
