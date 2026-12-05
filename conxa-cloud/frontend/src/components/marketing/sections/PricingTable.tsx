'use client'

import Link from 'next/link'
import type { Plan } from '@/api/cashfreeApi'
import { formatAmount, formatPeriod, formatPrice, normalizePlan } from '@/billing/billingData'
import { SectionHeader } from '../primitives/SectionHeader'
import { Reveal } from '../primitives/Reveal'
import { GlowButton } from '../primitives/GlowButton'
import { BOOKING_HREF } from '../home/ui'

/**
 * Static mirror of the backend's TIER_INFO (cashfree_routes.py) — prices and
 * feature lists live here so the marketing pages render without a backend
 * round-trip. If plan limits or prices change on the backend, update this
 * table to match.
 */
export const STATIC_PLANS: Plan[] = [
  {
    tier: 'free',
    name: 'Trial',
    amount: 0,
    annual_amount: 0,
    currency: 'INR',
    period: null,
    features: [
      '1 Builder seat',
      'Unlimited people who only run workflows',
      '1 computer',
      '25 builds/month',
      '5M AI tokens/month',
      'No ops dashboard',
      'No analytics retention',
      'Group permissions and admin approval',
      'Your own AI for building and running (provider key, company gateway or local model)',
    ],
  },
  {
    tier: 'starter',
    name: 'Team',
    amount: 19999,
    annual_amount: 199990,
    currency: 'INR',
    period: 'monthly',
    features: [
      '3 Builder seats',
      'Unlimited people who only run workflows',
      '3 computers',
      '200 builds/month',
      '20M AI tokens/month',
      'Basic dashboard',
      '90-day analytics retention',
      'Group permissions and admin approval',
      'Your own AI for building and running (provider key, company gateway or local model)',
    ],
  },
  {
    tier: 'pro',
    name: 'Business',
    amount: 49999,
    annual_amount: 499990,
    currency: 'INR',
    period: 'monthly',
    features: [
      '10 Builder seats',
      'Unlimited people who only run workflows',
      '10 computers',
      '500 builds/month',
      '60M AI tokens/month',
      'Full dashboard, drift detection, audit export',
      '365-day analytics retention',
      'Group permissions and admin approval',
      'Your own AI for building and running (provider key, company gateway or local model)',
    ],
  },
  {
    tier: 'enterprise',
    name: 'Enterprise',
    amount: 149999,
    annual_amount: 1499990,
    currency: 'INR',
    period: 'monthly',
    features: [
      '25 Builder seats',
      'Unlimited people who only run workflows',
      '25 computers',
      '1500 builds/month',
      '300M AI tokens/month',
      'Full dashboard, drift detection, audit export',
      'Custom analytics retention',
      'Group permissions and admin approval',
      'Your own AI for building and running (provider key, company gateway or local model)',
      'Keep workflow data local, or in your own S3-compatible storage',
    ],
  },
]

/**
 * The rung each tier buys, in outcome terms. This is the one growth story the whole site
 * is written around — the card states it, so the page doesn't need a separate ladder rail.
 */
const TIER_RUNG: Record<string, string> = {
  free: 'Prove it works, on one computer',
  starter: 'Run it across your team',
  pro: 'Run it across your company',
  enterprise: 'Run it your way, with your own AI and storage',
}

export const TIER_CTA: Record<string, { label: string; href: string }> = {
  free: { label: 'Start for free', href: '/sign-up' },
  starter: { label: 'Start on Team', href: '/sign-up' },
  pro: { label: 'Start on Business', href: '/sign-up' },
  enterprise: { label: 'Talk to us', href: BOOKING_HREF },
}

function TierCard({ plan, highlighted }: { plan: Plan; highlighted: boolean }) {
  const tier = normalizePlan(plan.tier)
  const cta = TIER_CTA[tier] ?? TIER_CTA.free

  return (
    <div
      className={`relative flex h-full flex-col rounded-2xl border p-7 ${
        highlighted ? 'border-[rgba(34,211,238,0.35)] bg-[#0d1420]' : 'border-white/6 bg-[#0f1620]'
      }`}
    >
      {highlighted && (
        <>
          <div
            className="absolute inset-x-0 top-0 h-[3px] rounded-t-2xl"
            style={{ background: 'linear-gradient(90deg, #22d3ee, #5eead4)' }}
            aria-hidden
          />
          <span className="mb-4 inline-flex w-fit items-center rounded-full border border-[rgba(34,211,238,0.3)] bg-[rgba(34,211,238,0.08)] px-2.5 py-1 text-xs font-medium uppercase tracking-widest text-[#22d3ee]">
            Distribution channel
          </span>
        </>
      )}
      <p className="text-lg font-semibold text-[#f4f5f7]">{plan.name}</p>
      <p className="mt-1 text-xs leading-relaxed text-[#9ba3af]">{TIER_RUNG[tier] ?? ''}</p>
      <p className="mt-5 flex items-baseline gap-1.5">
        <span className="text-3xl font-semibold tabular-nums text-[#f4f5f7]">{formatPrice(plan)}</span>
        <span className="text-sm text-[#6b7280]">/ {formatPeriod(plan)}</span>
      </p>
      {plan.annual_amount ? (
        <p className="mt-1 text-xs text-[#6b7280]">or {formatAmount(plan.annual_amount)} a year (2 months free)</p>
      ) : null}

      <ul className="mt-7 flex flex-1 flex-col gap-3">
        {plan.features.map((feature) => {
          // "No ops dashboard" with a cyan tick beside it reads as included. A feature the
          // tier withholds gets a dash, so the card can be skimmed for what you actually get.
          const absent = feature.startsWith('No ')
          return (
            <li
              key={feature}
              className={`flex items-start gap-2.5 text-sm ${absent ? 'text-[#6b7280]' : 'text-[#9ba3af]'}`}
            >
              <svg
                className={`mt-0.5 h-4 w-4 shrink-0 ${absent ? 'text-[#6b7280]' : 'text-cyan-400'}`}
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden
              >
                {absent ? (
                  <path d="M4 8h8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                ) : (
                  <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                )}
              </svg>
              <span>{feature}</span>
            </li>
          )
        })}
      </ul>

      <div className="mt-8">
        <GlowButton href={cta.href} variant={highlighted ? 'primary' : 'ghost'} className="w-full justify-center">
          {cta.label}
        </GlowButton>
      </div>
    </div>
  )
}

/**
 * `compact` is the homepage host: the four explainer columns stay
 * on /pricing so the homepage doesn't carry the whole billing FAQ. Never fork
 * this component — plans render from STATIC_PLANS above, and a second copy of
 * that table would drift the day prices change.
 */
export function PricingTable({ compact = false }: { compact?: boolean } = {}) {
  return (
    <section id="pricing" className="relative scroll-mt-20 bg-[#0b0f14] px-6 py-28">
      <div className="mx-auto max-w-6xl">
        <SectionHeader
          headline="Pay for reach, not for runs."
          sub="Unlimited installs and unlimited executions on every tier — including the free one — because execution happens on your machines and costs us nothing. What you pay for is how far your skills are allowed to travel."
        />

        <Reveal className="mt-14">
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {STATIC_PLANS.map((plan) => (
              <TierCard key={plan.tier} plan={plan} highlighted={normalizePlan(plan.tier) === 'pro'} />
            ))}
          </div>
        </Reveal>

        {compact ? (
          <div className="mt-12 flex justify-center border-t border-white/6 pt-10">
            <Link
              href="/pricing"
              className="text-sm font-medium text-[#22d3ee] transition-colors hover:text-[#5eead4]"
            >
              Compare every tier in full →
            </Link>
          </div>
        ) : (
        <div className="mt-14 grid gap-8 border-t border-white/6 pt-10 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-sm font-medium text-[#f4f5f7]">Build</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9ba3af]">
              One fresh compile through Conxa Cloud uses one build. Recording, editing, and testing workflows
              locally stay unlimited on every tier — only turning a recording into a runnable workflow draws from the pool.
            </p>
          </div>
          <div>
            <p className="text-sm font-medium text-[#f4f5f7]">Unlimited runs per install</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9ba3af]">
              Running is local. Once a workflow is on a computer, running it costs nothing extra — on any tier, at any
              volume.
            </p>
          </div>
          <div>
            <p className="text-sm font-medium text-[#f4f5f7]">AI models</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9ba3af]">
              Every plan can use the company's own AI for building and for running chat, with a provider key, a
              company gateway or a small model on each computer. Without that, Conxa's AI is used. The model
              Conxa uses can differ between plans.
            </p>
          </div>
          <div>
            <p className="text-sm font-medium text-[#f4f5f7]">AI tokens</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9ba3af]">
              Used by questions, workflow edits, repairs, chat and reading a spreadsheet when the workspace uses
              Conxa's AI, separate from builds. A job set to your own AI does not use these tokens.
            </p>
          </div>
        </div>
        )}
      </div>
    </section>
  )
}
