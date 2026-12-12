'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchImpact, type Impact } from '@/api/adminApi'
import { fetchRoiAssumptions, saveRoiAssumptions } from '@/api/workflowsApi'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { PageHeader } from '@/components/layout/PageHeader'
import { Sparkline } from '@/components/viz/Sparkline'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { errorMessage } from '@/lib/apiBase'
import { money } from '@/lib/format'
import { queryKeys } from '@/lib/queryKeys'
import { cn } from '@/lib/utils'
import { RangePicker } from './DashboardShell'
import { useRange } from './useRange'

const SPAN = { '7d': '7 days', '30d': '30 days', '90d': '90 days' } as const
const hours = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(n)

function Rate({ d }: { d: Impact }) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [rate, setRate] = useState(String(d.hourly_rate))
  const assumptions = useQuery({ queryKey: queryKeys.roiAssumptions(), queryFn: fetchRoiAssumptions, enabled: editing, retry: false })
  const save = useMutation({
    // The server keeps the other assumptions: send them back unchanged with the new rate.
    mutationFn: () => saveRoiAssumptions({ ...(assumptions.data ?? {}), hourly_rate: Number(rate) || 0 }),
    onSuccess: () => { setEditing(false); qc.invalidateQueries({ queryKey: ['impact'] }); qc.invalidateQueries({ queryKey: queryKeys.roiAssumptions() }) },
  })
  return (
    <section aria-labelledby="how-h" className="space-y-3">
      <h2 id="how-h" className="text-sm font-semibold text-zinc-100">How we worked this out</h2>
      <p className="text-sm text-zinc-300">Runs that worked × the minutes the task took by hand × your hourly rate ({money(d.hourly_rate, d.currency)}). This is an estimate from your numbers.</p>
      {editing ? (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <div className="space-y-1.5">
            <Label htmlFor="roi-rate">Hourly rate ({d.currency})</Label>
            <Input id="roi-rate" type="number" min="0" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="h-11 w-40 md:h-9" />
          </div>
          <Button type="submit" disabled={save.isPending || assumptions.isPending} className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8">{save.isPending ? 'Saving…' : 'Save'}</Button>
          <Button type="button" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => setEditing(false)}>Cancel</Button>
          {save.isError && <p role="alert" className="w-full text-sm text-red-300">{errorMessage(save.error)}</p>}
        </form>
      ) : (
        <Button variant="outline" className="min-h-11 sm:min-h-8" onClick={() => { setRate(String(d.hourly_rate)); setEditing(true) }}>Change the numbers</Button>
      )}
      <details className="text-sm text-zinc-300">
        <summary className="min-h-11 cursor-pointer py-2 md:min-h-0">Details</summary>
        <table className="mt-2 w-full text-left text-xs tabular-nums">
          <thead className="text-zinc-400"><tr><th scope="col" className="py-1 font-medium">Workflow</th><th scope="col" className="py-1 text-right font-medium">Minutes by hand</th><th scope="col" className="py-1 text-right font-medium">Runs that worked</th></tr></thead>
          <tbody>{d.by_workflow.map((w) => <tr key={w.skill_slug} className="border-t border-white/8"><td className="py-1.5 text-zinc-200">{w.name}</td><td className="text-right">{w.minutes_by_hand}</td><td className="text-right">{w.runs_worked}</td></tr>)}</tbody>
        </table>
      </details>
    </section>
  )
}

export function ImpactPage() {
  const [range] = useRange()
  const [by, setBy] = useState<'group' | 'workflow'>('group')
  const q = useQuery({ queryKey: ['impact', range], queryFn: () => fetchImpact(range), retry: false })
  const d = q.data
  const rows = d ? (by === 'group' ? d.by_group.map((g) => ({ key: g.group_id, name: g.name, hours: g.hours, value: g.value, href: `/workflows/${encodeURIComponent(g.group_id)}` })) : d.by_workflow.map((w) => ({ key: w.skill_slug, name: w.name, hours: w.hours, value: w.value, href: `/workflows/${encodeURIComponent(w.group_id)}/${encodeURIComponent(w.skill_slug)}` }))) : []
  const top = Math.max(1, ...rows.map((r) => r.hours))

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Impact" actions={<RangePicker />} />
      <main className="mx-auto w-full max-w-4xl space-y-12 px-4 py-10 sm:px-6">
        {q.isPending ? (
          <div className="space-y-6"><div className="grid gap-8 sm:grid-cols-2"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : q.isError || !d ? (
          <ErrorBlock title="We could not load your impact." error={q.error} onRetry={() => q.refetch()} />
        ) : d.runs_worked === 0 ? (
          <p className="text-sm text-zinc-300">{d.runs_uncounted ? `${d.runs_uncounted.toLocaleString('en-IN')} runs worked, but no workflow has its by-hand time set yet. Set it to see hours saved.` : 'No finished runs yet. Once your team runs a workflow, the hours saved appear here.'}</p>
        ) : (
          <>
            <section aria-label="Saved" className="space-y-6">
              <p className="text-xl text-zinc-400">In the last {SPAN[range]} Conxa saved your team</p>
              <div className="grid gap-8 sm:grid-cols-2">
                <div><p className="text-5xl font-semibold tabular-nums text-zinc-50">{hours(d.hours_saved)} {hours(d.hours_saved) === '1' ? 'hour' : 'hours'}</p><p className="mt-1 text-sm text-zinc-400">of work done</p></div>
                <div><p className="text-5xl font-semibold tabular-nums text-zinc-50">{money(d.value_amount, d.currency)}</p><p className="mt-1 text-sm text-zinc-400">at {money(d.hourly_rate, d.currency)} an hour</p></div>
              </div>
              <p className="text-sm text-zinc-400">{d.runs_worked.toLocaleString('en-IN')} runs counted{d.runs_uncounted ? ` (${d.runs_uncounted.toLocaleString('en-IN')} more worked but have no by-hand time set)` : ''} · {hours(d.hours_per_day)} {hours(d.hours_per_day) === '1' ? 'hour' : 'hours'} a day on average</p>
              <div className="flex items-center gap-4"><Sparkline values={d.monthly.map((m) => m.hours)} width={320} height={40} color="currentColor" className="text-zinc-400" /><p className="text-sm text-zinc-300">Saved per month</p></div>
            </section>

            <section aria-labelledby="src-h" className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 id="src-h" className="text-sm font-semibold text-zinc-100">Where it came from</h2>
                <div role="radiogroup" aria-label="Group by" className="inline-flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
                  {([['group', 'By group'], ['workflow', 'By workflow']] as const).map(([v, l]) => (
                    <button key={v} type="button" role="radio" aria-checked={by === v} onClick={() => setBy(v)} className={cn('min-h-11 rounded-md px-3 text-xs outline-none focus-visible:outline-2 focus-visible:outline-cyan-400/70 md:min-h-7', by === v ? 'bg-white/[0.09] text-zinc-100' : 'text-zinc-400 hover:text-zinc-100')}>{l}</button>
                  ))}
                </div>
              </div>
              <ul className="space-y-3">
                {rows.map((r) => (
                  <li key={r.key} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1">
                    {by === 'workflow' ? <Link href={r.href} className="text-sm text-zinc-100 hover:underline">{r.name}</Link> : <span className="text-sm text-zinc-100">{r.name}</span>}
                    <span className="text-right text-sm tabular-nums text-zinc-300">{hours(r.hours)} h · {money(r.value, d.currency)}</span>
                    <div className="col-span-2 h-1.5 rounded-full bg-white/8" aria-hidden><div className="h-full rounded-full bg-zinc-400/60" style={{ width: `${(r.hours / top) * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
              {d.excluded.length > 0 && (
                <div className="space-y-1 pt-2">
                  <h3 className="text-sm font-medium text-zinc-200">Add the minutes to include these</h3>
                  <ul className="list-disc pl-5 text-sm text-zinc-300">{d.excluded.map((w) => <li key={w.skill_slug}>{w.name}</li>)}</ul>
                  <p className="text-xs text-zinc-400">These are left out of the totals until their by-hand time is known. Re-record or edit it in Conxa to add its by-hand time.</p>
                </div>
              )}
            </section>
            <Rate d={d} />
          </>
        )}
      </main>
    </div>
  )
}
