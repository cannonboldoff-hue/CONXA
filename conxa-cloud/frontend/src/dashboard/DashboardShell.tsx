'use client'

import { Suspense, type ReactNode } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { cn } from '@/lib/utils'
import { RANGES, useRange } from './useRange'

export function RangePicker() {
  const [range, setRange] = useRange()
  return (
    <div
      role="radiogroup"
      aria-label="Time range"
      className="flex items-center rounded-lg border border-white/10 bg-white/[0.03] p-0.5"
    >
      {RANGES.map((option) => {
        const active = option.value === range
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.long}
            onClick={() => setRange(option.value)}
            className={cn(
              'min-h-11 rounded-md px-3 text-[11px] md:min-h-0 md:px-2.5 md:py-1 font-medium tabular-nums transition-colors',
              'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-cyan-400/70',
              active ? 'bg-white/[0.09] text-zinc-100' : 'text-zinc-400 hover:text-zinc-100',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/** Page frame for the Dashboard: title and the range picker. Refresh and the bell come from PageHeader. */
export function DashboardShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader
        title="Dashboard"
        actions={
          <Suspense fallback={null}>
            <RangePicker />
          </Suspense>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  )
}
