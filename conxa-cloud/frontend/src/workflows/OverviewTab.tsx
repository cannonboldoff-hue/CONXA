'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { fetchFix, fetchWorkflowRuns, type Range, type WorkflowRow } from '@/api/adminApi'
import { fetchTrackingWorkflow } from '@/api/workflowsApi'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { FixCard } from '@/components/admin/FixCard'
import { Sparkline } from '@/components/viz/Sparkline'
import { Skeleton } from '@/components/ui/skeleton'
import { rangeWord } from '@/dashboard/useRange'
import { queryKeys } from '@/lib/queryKeys'
import { HonestNumbers } from '@/workflows/HonestNumbers'
import { resultWord, whenWord } from '@/workflows/words'

function trendWords(rates: number[], word: string): string {
  if (rates.length < 2) return `Not enough runs to see a trend ${word}.`
  const half = Math.floor(rates.length / 2)
  const avg = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length
  const a = avg(rates.slice(0, half)), b = avg(rates.slice(half))
  if (Math.abs(b - a) < 3) return `Success has been steady ${word}.`
  return `Success ${b < a ? 'fell' : 'rose'} from ${Math.round(a)}% to ${Math.round(b)}% ${word}.`
}

export function OverviewTab({ row, range }: { row: WorkflowRow; range: Range }) {
  const base = `/workflows/${encodeURIComponent(row.group_id)}/${encodeURIComponent(row.skill_slug)}`
  const detail = useQuery({
    queryKey: queryKeys.trackingWorkflow(row.company, row.skill_slug, range),
    queryFn: () => fetchTrackingWorkflow(row.company, row.skill_slug, range),
    retry: false,
  })
  const runs = useQuery({ queryKey: ['workflow-runs', row.skill_slug, range, 'five'], queryFn: () => fetchWorkflowRuns(row.skill_slug, { range }), retry: false })
  const fix = useQuery({ queryKey: ['fixes', row.fix_waiting], queryFn: () => fetchFix(row.fix_waiting!), enabled: !!row.fix_waiting, retry: false })
  const word = rangeWord(range)

  const d = detail.data
  const weakest = d?.steps.filter((s) => s.attempts >= 5).sort((a, b) => a.success_rate - b.success_rate)[0]
  const rates = (d?.series ?? []).map((s) => s.success_rate).filter((n): n is number => n !== null)

  return (
    <div className="space-y-10">
      <section aria-label="Numbers" className="space-y-3">
        <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
          {([['Runs', row.runs], ['Worked', row.worked], ['Needed a person', row.needed_person], ['Failed', row.failed]] as const).map(([l, v]) => (
            <div key={l}><dd className="text-3xl font-semibold tabular-nums text-zinc-50">{v.toLocaleString()}</dd><dt className="text-[11px] text-zinc-500">{l}</dt></div>
          ))}
        </dl>
        <div className="flex items-center gap-4">
          <Sparkline values={rates} width={160} height={28} color="currentColor" className="text-zinc-500" />
          <p className="text-sm text-zinc-300">{trendWords(rates, word)}</p>
        </div>
      </section>

      {row.fix_waiting && (
        <section aria-labelledby="needs-h" className="space-y-3">
          <h2 id="needs-h" className="text-sm font-semibold text-zinc-100">Needs you</h2>
          {fix.isPending ? <Skeleton className="h-40 rounded-xl" /> : fix.data ? <FixCard fix={fix.data} /> : <ErrorBlock title="We could not load the waiting fix." error={fix.error} onRetry={() => fix.refetch()} />}
        </section>
      )}

      {detail.isPending ? (
        <Skeleton className="h-48" />
      ) : detail.isError ? (
        <ErrorBlock title="We could not load how this workflow is doing." error={detail.error} onRetry={() => detail.refetch()} />
      ) : (
        <>
          {d?.honest && <HonestNumbers data={d.honest} />}
          <section aria-labelledby="weak-h" className="space-y-2">
            <h2 id="weak-h" className="text-sm font-semibold text-zinc-100">Weakest step</h2>
            {weakest ? (
              <p className="text-sm text-zinc-300">
                Step {weakest.step_index ?? '?'}, “{weakest.step_label}”, is the weakest: it failed {weakest.failures} of {weakest.attempts} times
                {weakest.dominant_failure_code ? `, mostly because ${weakest.dominant_failure_code.replace(/_/g, ' ')}` : ''}.{' '}
                <Link className="underline underline-offset-2" href={`${base}?tab=steps&step=${weakest.step_index ?? ''}`}>Open the step</Link>
              </p>
            ) : (
              <p className="text-sm text-zinc-400">No step stands out.</p>
            )}
          </section>
        </>
      )}

      <section aria-labelledby="last-h" className="space-y-2">
        <h2 id="last-h" className="text-sm font-semibold text-zinc-100">Last five runs</h2>
        {runs.isPending ? <Skeleton className="h-24" /> : runs.isError ? (
          <ErrorBlock title="We could not load the latest runs." error={runs.error} onRetry={() => runs.refetch()} />
        ) : runs.data.runs.length === 0 ? (
          <p className="text-sm text-zinc-400">No runs {word}. Run it once from Conxa to see results here.</p>
        ) : (
          <ul className="divide-y divide-white/8">
            {runs.data.runs.slice(0, 5).map((r) => (
              <li key={r.run_id}>
                <Link href={`${base}/runs/${encodeURIComponent(r.run_id)}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 text-sm hover:bg-white/[0.03]">
                  <span className="text-zinc-300">{whenWord(r.at)} · {r.person?.name || r.person?.email || 'Someone'}</span>
                  <span className="text-zinc-100">{resultWord(r)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
