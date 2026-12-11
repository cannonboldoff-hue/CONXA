'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { MoreHorizontal, Users } from 'lucide-react'
import { toast } from 'sonner'
import { fetchGroupsSummary, fetchWorkflowsSummary, type WorkflowRow } from '@/api/adminApi'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { StatusWord } from '@/components/admin/StatusWord'
import { Breadcrumb } from '@/components/layout/Breadcrumb'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { RangePicker } from '@/dashboard/DashboardShell'
import { useRange } from '@/dashboard/useRange'
import { ago } from '@/lib/ago'
import { GroupAccessSidebar } from '@/workflows/GroupAccessSidebar'

type SortKey = 'name' | 'word' | 'runs' | 'worked' | 'needed_person' | 'failed' | 'last_run_at'
const WORD_RANK = { failing: 0, slipping: 1, healthy: 2, no_runs: 3 } as const
const SELECT = 'h-11 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-sm text-zinc-100 md:h-9'

export function GroupPage({ groupId }: { groupId: string }) {
  const router = useRouter()
  const [range] = useRange()
  const summary = useQuery({ queryKey: ['groups-summary', range], queryFn: () => fetchGroupsSummary(range), retry: false })
  const q = useQuery({ queryKey: ['workflows-summary', range, groupId], queryFn: () => fetchWorkflowsSummary(range, groupId), retry: false })
  const group = summary.data?.groups.find((g) => g.group_id === groupId)
  const name = group?.name ?? 'Group'
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 })
  const [people, setPeople] = useState(false)

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const list = (q.data?.rows ?? []).filter(
      (r) =>
        r.name.toLowerCase().includes(needle) &&
        (!status || (status === 'waiting' ? !!r.waiting_release : status === 'fix' ? !!r.fix_waiting : r.word === status)),
    )
    const val = (r: WorkflowRow): string | number =>
      sort.key === 'name' ? r.name.toLowerCase() : sort.key === 'word' ? WORD_RANK[r.word] : sort.key === 'last_run_at' ? r.last_run_at ?? 0 : r[sort.key]
    return list.sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1
      const x = val(a), y = val(b)
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir
    })
  }, [q.data, search, status, sort])

  const th = (key: SortKey, label: string, right = false) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={`py-2 pr-4 font-medium ${right ? 'text-right' : ''}`}>
      <button type="button" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))} className="min-h-11 rounded outline-none hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-cyan-400/70 md:min-h-0">
        {label}{sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
      </button>
    </th>
  )
  const base = `/workflows/${encodeURIComponent(groupId)}`
  const num = (r: WorkflowRow, v: number, result: string) => (
    <Link href={`${base}/${encodeURIComponent(r.skill_slug)}?tab=runs&result=${result}`} onClick={(e) => e.stopPropagation()} className="tabular-nums underline-offset-2 hover:underline">{v}</Link>
  )

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        breadcrumb={<Breadcrumb items={[{ label: 'Workflows', href: '/workflows' }, { label: name }]} />}
        title={name}
        description={group ? `${group.workflows} workflows · ${group.people} people` : undefined}
        actions={
          <>
            {group && <StatusWord word={group.word} count={group.word === 'needs_you' ? group.needs_you : undefined} className="hidden sm:inline-flex" />}
            <RangePicker />
            <Button variant="outline" className="min-h-11 xl:hidden sm:min-h-8" onClick={() => setPeople(true)}><Users aria-hidden /> People</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label="More about this group"><MoreHorizontal aria-hidden /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => { void navigator.clipboard?.writeText(groupId); toast('Copied.') }}>Copy group ID</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => router.push('/workflows')}>Rename or delete this group</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      {summary.data?.groups.some((g) => g.group_id === groupId && g.status === 'deleted') && (
        <p role="status" className="mx-4 mt-4 text-sm text-amber-200 sm:mx-6">
          This group was deleted. Restore it from <Link href="/workflows" className="underline underline-offset-2">Workflows</Link>.
        </p>
      )}
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_320px]">
        <main className="min-w-0 space-y-4 px-4 py-6 sm:px-6">
          <div className="flex flex-wrap gap-3">
            <Input aria-label="Search workflows" placeholder="Search workflows" value={search} onChange={(e) => setSearch(e.target.value)} className="h-11 max-w-xs md:h-9" />
            <select aria-label="Status" className={SELECT} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="healthy">Healthy</option>
              <option value="no_runs">No runs yet</option>
              <option value="slipping">Slipping</option>
              <option value="failing">Failing</option>
              <option value="waiting">Waiting for release</option>
              <option value="fix">Fix waiting</option>
            </select>
          </div>

          {q.isPending ? (
            <div className="space-y-2">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : q.isError ? (
            <ErrorBlock title="We could not load this group’s workflows." error={q.error} onRetry={() => q.refetch()} />
          ) : (q.data?.rows.length ?? 0) === 0 ? (
            <p className="text-sm text-zinc-300">No workflows in {name} yet. An author makes them in Conxa, in the Builder tab.</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-zinc-300">{search.trim() ? `No workflow matches “${search.trim()}”.` : 'No workflow matches this filter.'}</p>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-zinc-400">
                    <tr>
                      {th('name', 'Workflow')}{th('word', 'Status')}{th('runs', 'Runs')}{th('worked', 'Worked')}{th('needed_person', 'Needed a person')}{th('failed', 'Failed')}{th('last_run_at', 'Last run')}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {rows.map((r) => (
                      <tr key={r.skill_slug} onClick={() => router.push(`${base}/${encodeURIComponent(r.skill_slug)}`)} className={`cursor-pointer hover:bg-white/[0.03] ${r.archived ? 'opacity-60' : ''}`}>
                        <td className="py-3 pr-4">
                          <Link href={`${base}/${encodeURIComponent(r.skill_slug)}`} onClick={(e) => e.stopPropagation()} className="text-zinc-100 hover:underline">{r.name}</Link>
                          <span className="ml-2 inline-flex gap-1 align-middle">
                            {r.archived && <Tag>Archived</Tag>}
                            {r.waiting_release && <Tag>Waiting for release</Tag>}
                            {r.fix_waiting && <Tag>Fix waiting</Tag>}
                          </span>
                        </td>
                        <td className="py-3 pr-4"><StatusWord word={r.word} /></td>
                        <td className="py-3 pr-4 tabular-nums text-zinc-300">{r.runs}</td>
                        <td className="py-3 pr-4">{num(r, r.worked, 'worked')}</td>
                        <td className="py-3 pr-4">{num(r, r.needed_person, 'needed_person')}</td>
                        <td className="py-3 pr-4">{num(r, r.failed, 'failed')}</td>
                        <td className="whitespace-nowrap py-3 pr-4 text-zinc-300">{r.last_run_at ? ago(r.last_run_at) : 'Never'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="divide-y divide-white/8 md:hidden">
                {rows.map((r) => (
                  <li key={r.skill_slug} className={r.archived ? 'opacity-60' : ''}>
                    <Link href={`${base}/${encodeURIComponent(r.skill_slug)}`} className="block min-h-11 py-3">
                      <span className="flex items-center justify-between gap-3">
                        <span className="text-sm text-zinc-100">{r.name}</span>
                        <StatusWord word={r.word} />
                      </span>
                      <span className="mt-1 block text-xs text-zinc-400">{r.runs} runs · {r.worked} worked · {r.failed} failed · {r.last_run_at ? ago(r.last_run_at) : 'never run'}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </main>
        <aside className="hidden bg-white/[0.02] px-5 py-6 xl:sticky xl:top-0 xl:block xl:max-h-dvh xl:self-start xl:overflow-y-auto">
          <GroupAccessSidebar groupId={groupId} groupName={name} />
        </aside>
      </div>
      <Sheet open={people} onOpenChange={setPeople}>
        <SheetContent side="right" className="overflow-y-auto border-white/10 bg-[#0d0f12] p-5">
          <SheetTitle className="sr-only">People in {name}</SheetTitle>
          <SheetDescription className="sr-only">Who can use this group.</SheetDescription>
          <GroupAccessSidebar groupId={groupId} groupName={name} />
        </SheetContent>
      </Sheet>
    </div>
  )
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="rounded bg-white/[0.06] px-1.5 text-[11px] text-zinc-300">{children}</span>
}
