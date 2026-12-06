'use client'

import { useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import type { Range, WorkflowRow } from '@/api/adminApi'
import { fetchTrackingWorkflow } from '@/api/workflowsApi'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { Skeleton } from '@/components/ui/skeleton'
import { queryKeys } from '@/lib/queryKeys'
import { cn } from '@/lib/utils'

export function StepsTab({ row, range }: { row: WorkflowRow; range: Range }) {
  const step = useSearchParams().get('step')
  const q = useQuery({
    queryKey: queryKeys.trackingWorkflow(row.company, row.skill_slug, range),
    queryFn: () => fetchTrackingWorkflow(row.company, row.skill_slug, range),
    retry: false,
  })
  useEffect(() => {
    if (step && q.data) document.getElementById(`step-${step}`)?.scrollIntoView({ block: 'center', behavior: 'auto' })
  }, [step, q.data])

  if (q.isPending) return <div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12" />)}</div>
  if (q.isError) return <ErrorBlock title="We could not load the steps." error={q.error} onRetry={() => q.refetch()} />
  const steps = q.data.steps
  if (steps.length === 0) return <p className="text-sm text-zinc-300">No step data yet. It appears after the first run.</p>
  const weakest = [...steps].filter((s) => s.attempts >= 5).sort((a, b) => a.success_rate - b.success_rate)[0]

  return (
    <ol className="divide-y divide-white/8">
      {steps.map((s, i) => {
        const isWeak = s === weakest
        const picked = step !== null && String(s.step_index) === step
        return (
          <li key={`${s.step_index}-${i}`} id={`step-${s.step_index}`} className={cn('py-3', (isWeak || picked) && 'bg-white/[0.04] px-3 -mx-3 rounded-lg')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-zinc-100">{s.step_index ?? i + 1}. {s.step_label}{isWeak && <span className="ml-2 rounded bg-white/[0.08] px-1.5 text-[11px] text-zinc-200">Weakest</span>}</p>
              <p className="text-xs tabular-nums text-zinc-300">fails {s.failures} of {s.attempts}</p>
            </div>
            <div className="mt-2 h-1 rounded-full bg-white/8" aria-hidden><div className="h-full rounded-full bg-zinc-300" style={{ width: `${Math.max(0, Math.min(100, s.success_rate))}%` }} /></div>
            <details className="mt-2 text-xs text-zinc-300">
              <summary className="min-h-11 cursor-pointer py-2 md:min-h-0 md:py-0">Details</summary>
              <dl className="mt-2 space-y-1 tabular-nums">
                <div>Step number: {s.step_index ?? '—'}</div>
                <div>Attempts: {s.attempts}</div>
                <div>Recoveries: {s.recoveries}</div>
                <div>Most common problem: {s.dominant_failure_code ? s.dominant_failure_code.replace(/_/g, ' ') : 'none'}{s.dominant_failure_code ? <span className="ml-2 font-mono text-[11px] text-zinc-500">{s.dominant_failure_code}</span> : null}</div>
                <div>Check pass rate: {s.assertion_pass_rate === null ? 'no checks' : `${s.assertion_pass_rate}%`}</div>
              </dl>
            </details>
          </li>
        )
      })}
    </ol>
  )
}
