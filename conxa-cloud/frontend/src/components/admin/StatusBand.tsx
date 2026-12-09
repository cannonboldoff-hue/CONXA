'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { fetchFleetHealth, type FleetHealth, type Range, type RunCounts } from '@/api/adminApi'
import { ToneIcon } from '@/components/admin/StatusWord'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { Sparkline } from '@/components/viz/Sparkline'
import { Skeleton } from '@/components/ui/skeleton'
import { rangeWord } from '@/dashboard/useRange'
import { toneStyle, type Tone } from '@/lib/tone'

const STATE: Record<FleetHealth['state'], { word: string; tone: Tone }> = {
  all_good: { word: 'All good.', tone: 'good' },
  needs_you: { word: 'Needs you.', tone: 'warn' },
  trouble: { word: 'Trouble.', tone: 'bad' },
}

const CELLS: { key: keyof RunCounts; label: string; calm: boolean }[] = [
  { key: 'runs', label: 'Runs', calm: false },
  { key: 'worked', label: 'Worked', calm: false },
  { key: 'needed_person', label: 'Needed a person', calm: true },
  { key: 'failed', label: 'Failed', calm: true },
]

function change(now: number, before: number, calm: boolean): string {
  if (now === before) return 'same as before'
  const up = now > before
  if (calm || before === 0) return up ? 'up' : 'down'
  const pct = Math.round((Math.abs(now - before) / before) * 100)
  return `${up ? 'up' : 'down'} ${pct}% on the period before`
}

const fmt = (n: number) => n.toLocaleString()

export function StatusBand({ range }: { range: Range }) {
  const q = useQuery({ queryKey: ['fleet', range], queryFn: () => fetchFleetHealth(range), retry: false, refetchInterval: 30_000 })
  const word = rangeWord(range)

  if (q.isPending) {
    return (
      <div className="space-y-6" aria-busy="true">
        <Skeleton className="h-9 w-3/4" />
        <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">{CELLS.map((c) => <Skeleton key={c.key} className="h-16" />)}</div>
      </div>
    )
  }
  if (q.isError || !q.data) return <ErrorBlock title="We could not load your fleet’s health." error={q.error} onRetry={() => q.refetch()} />

  const d = q.data
  const empty = d.runs === 0
  const offline = d.computers_total - d.computers_online
  // With too few runs to judge, a failed run is said first and plainly ("3 of 8 runs failed"); a headline of
  // "Mostly good." above a failure count read as a contradiction (live test UX-06).
  const fewFailed = !d.judged && d.failed > 0
  const soft = d.state === 'all_good' && offline > 0 && !fewFailed
  const { word: stateWord, tone } = soft ? { word: 'Mostly good.', tone: 'warn' as Tone } : STATE[d.state]
  const hi = 'text-zinc-50'
  return (
    <div className="space-y-6">
      {empty ? (
        <div className="space-y-2">
          <h2 className="text-2xl tracking-tight text-zinc-400 sm:text-3xl">
            <span className={hi}>0</span> of <span className={hi}>0</span> runs {word} worked.
          </h2>
          <p className="text-sm text-zinc-400">
            No runs yet. When your team runs a workflow, its numbers fill in here.{' '}
            <Link href="/workflows" className="text-zinc-200 underline underline-offset-2">Open Workflows</Link>
          </p>
        </div>
      ) : (
      <h2 className="text-2xl tracking-tight text-zinc-400 sm:text-3xl">
        {fewFailed ? (
          <>
            <span className={`inline-flex items-center gap-2 ${toneStyle('warn').text}`}>
              <ToneIcon tone="warn" className="size-6 shrink-0" />
              <span><span className={hi}>{fmt(d.failed)}</span> of <span className={hi}>{fmt(d.runs)}</span> runs {word} failed.</span>
            </span>
            {' '}Too few runs to judge yet.
          </>
        ) : (
          <>
            <span className={`inline-flex items-center gap-2 ${toneStyle(tone).text}`}>
              <ToneIcon tone={tone} className="size-6 shrink-0" />
              {stateWord}
            </span>{' '}
            <span className={hi}>{fmt(d.worked)}</span> of <span className={hi}>{fmt(d.runs)}</span> runs {word} worked.
            {!d.judged ? ' Too few runs to judge yet.' : ''}
          </>
        )}
        {offline > 0 ? ` ${offline} ${offline === 1 ? 'computer is' : 'computers are'} offline.` : ''}
      </h2>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4 sm:divide-x sm:divide-white/8">
        {CELLS.map((c, i) => (
          <div key={c.key} className={i > 0 ? 'sm:pl-6' : ''}>
            <dt className="text-[11px] text-zinc-500">{c.label}</dt>
            <dd className="mt-1 flex items-end justify-between gap-2">
              <span className="text-xl font-semibold tabular-nums text-zinc-100">{fmt(d[c.key] ?? 0)}</span>
              <Sparkline values={(d.series ?? []).map((s) => s[c.key])} width={64} height={18} color="currentColor" className="text-zinc-500" />
            </dd>
            <dd className="mt-1 text-[11px] text-zinc-500">{change(d[c.key] ?? 0, d.previous?.[c.key] ?? 0, c.calm)}</dd>
          </div>
        ))}
      </dl>
      <Link
        href="/fleet?tab=computers"
        className="inline-flex min-h-11 items-center gap-1 text-sm text-zinc-300 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400/70 md:min-h-0"
      >
        Computers online: {d.computers_online} of {d.computers_total}
        <ChevronRight className="size-4" aria-hidden />
      </Link>
    </div>
  )
}
