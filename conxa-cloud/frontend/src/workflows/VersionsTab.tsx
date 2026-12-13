'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { rejectVersion } from '@/api/accessApi'
import { deployFix, fetchFix, rejectFix, type Fix, type WorkflowRow } from '@/api/adminApi'
import { fetchReleaseDiff, fetchSkillPackVersions, rollbackRelease, type SkillPackVersion } from '@/api/workflowsApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { deploySentence } from '@/components/admin/FixCard'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { ReleaseSheet } from '@/components/admin/ReleaseSheet'
import { DiffPanel } from '@/components/release/DiffPanel'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { errorMessage } from '@/lib/apiBase'
import { canRollbackTo, changeCounts } from '@/lib/releaseState'
import { queryKeys } from '@/lib/queryKeys'
import { whenWord } from '@/workflows/words'

type Act = 'release' | 'deploy' | 'reject' | 'rollback'

function originWords(v: SkillPackVersion, fix?: Fix): string {
  const who = v.made_by?.name || 'someone'
  if (v.origin === 'ai_fix') return `Fixed by an AI for ${fix?.allowed_by.name ?? who}, with their OK`
  if (v.origin === 'edited') return `Edited by ${who}`
  if (v.origin === 'popup_answer') return `Popup answer from ${who}`
  return v.made_by?.name ? `Recorded by ${who}` : 'Recorded'
}

function Item({ v, row, live, previousStable, openFix, groupName }: { v: SkillPackVersion; row: WorkflowRow; live: string | null; previousStable: string | null; openFix: boolean; groupName: string }) {
  const qc = useQueryClient()
  const [act, setAct] = useState<Act | null>(null)
  const [why, setWhy] = useState('')
  const fixQ = useQuery({ queryKey: ['fixes', v.fix_id], queryFn: () => fetchFix(v.fix_id!), enabled: !!v.fix_id, retry: false })
  const fix = fixQ.data
  const diff = useQuery({ queryKey: queryKeys.releaseDiff(row.skill_slug, v.version), queryFn: () => fetchReleaseDiff(row.skill_slug, v.version), retry: false })

  const isLive = v.version === live
  const ready = v.status === 'ready'
  const fixWaiting = fix?.outcome === 'waiting'
  const tag = isLive ? 'Live' : fix?.outcome === 'rejected' || v.status === 'rejected' ? 'Rejected' : fix?.outcome === 'rolled_back' ? 'Rolled back' : ready ? 'Waiting for release' : 'Earlier'
  const done = () => {
    setAct(null)
    for (const k of ['workflows-summary', 'attention', 'fixes', 'fleet', 'groups-summary']) qc.invalidateQueries({ queryKey: [k] })
    qc.invalidateQueries({ queryKey: queryKeys.skillPackVersions(row.skill_slug) })
  }
  const rollbackText = `Roll ${row.name} back to v${v.version}? Its computers go back to v${v.version} at their next sync.`
  const rejectText = fix ? `Reject this fix? It will not reach any computer. ${fix.allowed_by.name} can make a new one.` : `Reject v${v.version}? It will not reach any computer.`
  const m = useMutation({
    mutationFn: async () => {
      if (act === 'deploy' && fix) return deployFix(fix.fix_id, deploySentence(fix))
      if (act === 'reject') return fix ? rejectFix(fix.fix_id, why.trim()) : rejectVersion(row.skill_slug, v.version, why.trim())
      if (act === 'rollback') return rollbackRelease(row.skill_slug, v.version)
    },
    onSuccess: done,
  })
  const d = diff.data && diff.data.available ? diff.data : null
  const counts = d ? changeCounts(d) : null
  const rejectable = (ready && !isLive) || fixWaiting

  return (
    <li className="space-y-3 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-zinc-100">v{v.version} <span className="ml-2 font-normal text-zinc-300">{originWords(v, fix)}</span></p>
        <p className="text-xs text-zinc-400">{whenWord(v.published_at * 1000)} · <span className="rounded bg-white/[0.06] px-1.5 text-zinc-200">{tag}</span></p>
      </div>
      {fix && (
        <dl className="space-y-2">
          {([['What broke', fix.words.what_broke], ['Why', fix.words.why], ['How it was fixed', fix.words.how_fixed]] as const).map(([k, t]) => (
            <div key={k} className="sm:flex sm:gap-4"><dt className="w-28 shrink-0 text-xs text-zinc-400">{k}</dt><dd className="text-sm text-zinc-200">{t}</dd></div>
          ))}
        </dl>
      )}
      {v.popup_notes?.map((note) => <p key={note} className="text-sm text-zinc-200">{note}</p>)}
      <div className="flex flex-wrap gap-2">
        {ready && !isLive && <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={() => setAct('release')}>Release…</Button>}
        {fixWaiting && <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={() => setAct('deploy')}>Deploy fix</Button>}
        {rejectable && <Button variant="ghost" size="sm" className="min-h-11 text-red-300 sm:min-h-7" onClick={() => setAct('reject')}>Reject…</Button>}
        {canRollbackTo(v, live) && v.version === previousStable && <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-7" onClick={() => setAct('rollback')}>Roll back…</Button>}
      </div>
      <details open={openFix} className="text-sm text-zinc-300">
        <summary className="min-h-11 cursor-pointer py-2 md:min-h-0 md:py-0">See what changed</summary>
        {diff.isPending ? <Skeleton className="mt-2 h-10" /> : !d ? (
          <p className="mt-2 text-xs text-zinc-400">{diff.isError ? errorMessage(diff.error) : 'The comparison is not available for this version.'}</p>
        ) : (
          <div className="mt-2 space-y-2">
            <p className="text-sm text-zinc-200">{counts!.total === 0 ? 'No steps changed.' : `${counts!.added} added, ${counts!.modified} changed, ${counts!.removed} removed.`}</p>
            <details className="text-xs text-zinc-400">
              <summary className="min-h-11 cursor-pointer py-2 md:min-h-0">Technical details</summary>
              <div className="mt-2 space-y-2">
                <p>Versions: v{d.from_version ?? '—'} → v{d.to_version}{fix ? ` · Model: ${fix.technical.model} · Steps ${fix.technical.first_step}–${fix.technical.last_step}` : ''}</p>
                <DiffPanel diff={d} previousVersion={d.from_version} />
              </div>
            </details>
          </div>
        )}
      </details>
      <ReleaseSheet open={act === 'release'} onOpenChange={(o) => !o && setAct(null)} skillSlug={row.skill_slug} workflowName={row.name} version={v.version} groupName={groupName} people={row.people} onDone={done} />
      <ConfirmSheet
        open={act === 'deploy' || act === 'reject' || act === 'rollback'}
        onOpenChange={(o) => !o && setAct(null)}
        title={act === 'deploy' ? 'Deploy this fix?' : act === 'reject' ? (fix ? 'Reject this fix?' : 'Reject this version?') : 'Roll back?'}
        sentence={act === 'deploy' && fix ? deploySentence(fix) : act === 'reject' ? (
          <>
            {rejectText}
            {/* The author sees this in Conxa (T-BUG-33). */}
            <label className="mt-3 block text-xs text-zinc-400">What should the author change? (they will see this)
              <textarea value={why} onChange={(e) => setWhy(e.target.value)} maxLength={500} rows={3} className="mt-1 w-full rounded-md border border-white/10 bg-white/[0.04] p-2 text-sm text-zinc-100" />
            </label>
          </>
        ) : rollbackText}
        confirmLabel={act === 'deploy' ? 'Yes, deploy' : act === 'reject' ? 'Reject' : 'Roll back'}
        destructive={act === 'reject'}
        pending={m.isPending}
        error={m.error ? errorMessage(m.error) : null}
        onConfirm={() => m.mutate()}
      />
    </li>
  )
}

export function VersionsTab({ row, groupName }: { row: WorkflowRow; groupName: string }) {
  const fixParam = useSearchParams().get('fix')
  const q = useQuery({ queryKey: queryKeys.skillPackVersions(row.skill_slug), queryFn: () => fetchSkillPackVersions(row.skill_slug), retry: false })
  if (q.isPending) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
  if (q.isError) return <ErrorBlock title="We could not load the versions." error={q.error} onRetry={() => q.refetch()} />
  const live = q.data.current_stable?.version ?? null
  const list = [...q.data.versions].sort((a, b) => b.published_at - a.published_at)
  const earlier = list.filter((v) => v.version !== live && v.status !== 'ready' && v.published_at < (q.data.current_stable?.published_at ?? Infinity))
  const previousStable = earlier[0]?.version ?? null
  if (list.length === 0) return <p className="text-sm text-zinc-300">No versions yet.</p>
  return (
    <ol className="divide-y divide-white/8">
      {list.map((v) => (
        <Item key={v.version} v={v} row={row} live={live} previousStable={previousStable} openFix={!!fixParam && v.fix_id === fixParam} groupName={groupName} />
      ))}
    </ol>
  )
}
