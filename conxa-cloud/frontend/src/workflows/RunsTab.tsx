'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useInfiniteQuery } from '@tanstack/react-query'
import { fetchWorkflowRuns, type Range, type WorkflowRow } from '@/api/adminApi'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { rangeWord } from '@/dashboard/useRange'
import { RESULT_FILTER, TRIGGER_WORD, resultWord, whenWord } from '@/workflows/words'

const SELECT = 'h-11 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-sm text-zinc-100 md:h-9'

export function RunsTab({ row, range }: { row: WorkflowRow; range: Range }) {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const result = search.get('result') ?? ''
  const person = search.get('person') ?? ''
  const trigger = search.get('trigger') ?? ''
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(search.toString())
    if (v) p.set(k, v)
    else p.delete(k)
    router.replace(`${pathname}?${p.toString()}`, { scroll: false })
  }
  const clear = () => {
    const p = new URLSearchParams(search.toString())
    for (const k of ['result', 'person', 'trigger']) p.delete(k)
    router.replace(`${pathname}?${p.toString()}`, { scroll: false })
  }

  const q = useInfiniteQuery({
    queryKey: ['workflow-runs', row.skill_slug, range, result, person, trigger],
    queryFn: ({ pageParam }) => fetchWorkflowRuns(row.skill_slug, { range, result, person, trigger, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    retry: false,
  })
  const runs = useMemo(() => q.data?.pages.flatMap((p) => p.runs) ?? [], [q.data])
  const people = useMemo(() => {
    const m = new Map<string, string>()
    if (person) m.set(person, person)
    for (const r of runs) if (r.person) m.set(r.person.email, r.person.name)
    return [...m]
  }, [runs, person])
  const base = `/workflows/${encodeURIComponent(row.group_id)}/${encodeURIComponent(row.skill_slug)}`
  const filtered = !!(result || person || trigger)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-3">
        <select aria-label="Result" className={SELECT} value={result} onChange={(e) => set('result', e.target.value)}>
          {RESULT_FILTER.map((o) => <option key={o.v} value={o.v}>{o.v ? o.l : 'All results'}</option>)}
        </select>
        <select aria-label="Person" className={SELECT} value={person} onChange={(e) => set('person', e.target.value)}>
          <option value="">Everyone</option>
          {people.map(([email, name]) => <option key={email} value={email}>{name}</option>)}
        </select>
      </div>

      {q.isPending ? (
        <div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : q.isError ? (
        <ErrorBlock title="We could not load the runs." error={q.error} onRetry={() => q.refetch()} />
      ) : runs.length === 0 ? (
        filtered ? (
          <p className="text-sm text-zinc-300">No runs match these filters. <Button variant="link" className="min-h-11 px-1 sm:min-h-0" onClick={clear}>Clear filters</Button></p>
        ) : (
          <p className="text-sm text-zinc-300">No runs {rangeWord(range)}. Run it once from Conxa to see results here.</p>
        )
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs text-zinc-400">
                <tr>{['When', 'Who', 'Computer', 'How started', 'Result'].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {runs.map((r) => (
                  <tr key={r.run_id} onClick={() => router.push(`${base}/runs/${encodeURIComponent(r.run_id)}`)} className="cursor-pointer hover:bg-white/[0.03]">
                    <td className="whitespace-nowrap py-3 pr-4">
                      <Link href={`${base}/runs/${encodeURIComponent(r.run_id)}`} onClick={(e) => e.stopPropagation()} className="text-zinc-100 hover:underline">{whenWord(r.at)}</Link>
                    </td>
                    <td className="py-3 pr-4 text-zinc-300">{r.person?.name ?? '—'}</td>
                    <td className="py-3 pr-4 text-zinc-300">{r.computer ?? '—'}</td>
                    <td className="py-3 pr-4 text-zinc-300">{r.trigger ? TRIGGER_WORD[r.trigger] : '—'}</td>
                    <td className="py-3 pr-4 text-zinc-100">{resultWord(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {q.hasNextPage && (
            <Button variant="outline" className="min-h-11 sm:min-h-8" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
              {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </Button>
          )}
        </>
      )}
    </div>
  )
}
