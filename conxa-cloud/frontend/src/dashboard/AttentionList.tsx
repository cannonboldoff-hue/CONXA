'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'
import { fetchAttention, fetchFix, type AttentionItem } from '@/api/adminApi'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { FixCard } from '@/components/admin/FixCard'
import { ReleaseSheet } from '@/components/admin/ReleaseSheet'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { waited } from '@/lib/ago'
import { rangeWord, useRange } from '@/dashboard/useRange'

const ROW = 'flex flex-col gap-3 rounded-lg border border-white/8 bg-white/[0.02] p-4 sm:flex-row sm:items-center sm:justify-between'

function Row({ text, bad, children }: { text: string; bad?: boolean; children: React.ReactNode }) {
  return (
    <li className={ROW}>
      <p className={`text-sm ${bad ? 'text-red-200' : 'text-zinc-200'}`}>{text}</p>
      <div className="shrink-0">{children}</div>
    </li>
  )
}

function LinkButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" asChild>
      <Link href={href}>{children}</Link>
    </Button>
  )
}

function FixItem({ item, first }: { item: AttentionItem; first: boolean }) {
  const q = useQuery({ queryKey: ['fixes', item.fix_id], queryFn: () => fetchFix(item.fix_id!), enabled: !!item.fix_id, retry: false })
  if (q.isPending) return <li><Skeleton className="h-40 rounded-xl" /></li>
  if (q.isError || !q.data) return <li><ErrorBlock title="We could not load this fix." error={q.error} onRetry={() => q.refetch()} /></li>
  return <li><FixCard fix={q.data} primary={first} /></li>
}

export function ReleaseItem({ item, groupName }: { item: AttentionItem; groupName: string | null }) {
  const [open, setOpen] = useState(false)
  const wf = item.workflow
  if (!wf || !item.version) return null
  const who = item.person?.name || item.person?.email || 'Someone'
  return (
    <Row text={item.origin === 'popup_answer'
      ? `An answer ${who} gave during a run changes ${wf.name}. v${item.version} is waiting for you to release it.`
      : `${who} approved ${wf.name} v${item.version}. It is waiting for you to release it.`}>
      <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={() => setOpen(true)}>Release…</Button>
      <ReleaseSheet open={open} onOpenChange={setOpen} skillSlug={wf.skill_slug} workflowName={wf.name} version={item.version} groupName={groupName} people={item.people} />
    </Row>
  )
}

export function AttentionList() {
  const [range] = useRange()
  const q = useQuery({ queryKey: ['attention'], queryFn: () => fetchAttention(), retry: false, refetchInterval: 60_000 })
  const items = q.data?.items ?? []
  const firstFixId = items.find((i) => i.kind === 'ai_fix_waiting')?.id

  return (
    <section aria-labelledby="needs-you" className="space-y-4">
      <h2 id="needs-you" className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
        Needs you
        {items.length > 0 && <span className="rounded-full bg-white/10 px-1.5 text-[11px] tabular-nums text-zinc-200">{items.length}</span>}
      </h2>

      {q.isPending ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : q.isError ? (
        <ErrorBlock title="We could not load what needs you." error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-zinc-300">
          <CheckCircle2 className="size-4 text-emerald-300" aria-hidden /> Nothing needs you right now.
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((it) => {
            const wf = it.workflow
            const g = it.group
            const base = wf && g ? `/workflows/${encodeURIComponent(g.group_id)}/${encodeURIComponent(wf.skill_slug)}` : '/workflows'
            switch (it.kind) {
              case 'ai_fix_waiting':
                return <FixItem key={it.id} item={it} first={it.id === firstFixId} />
              case 'wrong_action':
                return (
                  <Row key={it.id} bad text={`${wf?.name ?? 'A workflow'} did something it should not have, ${it.count ?? 1} time${(it.count ?? 1) === 1 ? '' : 's'}. Check it before it runs again.`}>
                    <LinkButton href={`${base}?tab=runs&result=failed`}>See what happened</LinkButton>
                  </Row>
                )
              case 'workflow_failing':
                return (
                  <Row key={it.id} text={`${wf?.name ?? 'A workflow'} did not finish ${it.count ?? 1} times ${rangeWord(range)}. Nobody has fixed it yet.`}>
                    <LinkButton href={`${base}?tab=runs&result=failed`}>See what happened</LinkButton>
                  </Row>
                )
              case 'run_waiting':
                return (
                  <Row key={it.id} text={`${wf?.name ?? 'A workflow'} in ${g?.name ?? 'a group'} has waited for ${it.person?.name ?? 'a person'} for ${waited(it.since)}.`}>
                    <LinkButton href={it.run_id ? `${base}/runs/${encodeURIComponent(it.run_id)}` : `${base}?tab=runs`}>{it.run_id ? 'See the run' : 'See the runs'}</LinkButton>
                  </Row>
                )
              case 'release_waiting':
                return <ReleaseItem key={it.id} item={it} groupName={g?.name ?? null} />
              case 'success_below_target':
                return (
                  <Row key={it.id} text={`Success was ${it.count ?? 0}% ${rangeWord(range)}, under the 95% aim. Open Workflows to see which one slipped.`}>
                    <LinkButton href="/workflows">Open Workflows</LinkButton>
                  </Row>
                )
              case 'sign_in_expired':
                return (
                  <Row key={it.id} text={`The saved sign-in used by ${wf?.name ?? 'a workflow'} in ${g?.name ?? 'a group'} has expired. The next run will stop until someone signs in again.`}>
                    <LinkButton href={g ? `/workflows/${encodeURIComponent(g.group_id)}` : '/workflows'}>See which</LinkButton>
                  </Row>
                )
            }
          })}
        </ul>
      )}

      <p className="text-sm text-zinc-400">
        Want one workflow’s numbers? <Link href="/workflows" className="text-zinc-200 underline underline-offset-2">Open Workflows</Link>.
      </p>
    </section>
  )
}
