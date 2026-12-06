'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { deployFix, fetchAttention, fetchFixes, type Fix } from '@/api/adminApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { FixCard } from '@/components/admin/FixCard'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ReleaseItem } from '@/dashboard/AttentionList'
import { errorMessage } from '@/lib/apiBase'

export function WaitingTab() {
  const qc = useQueryClient()
  const fixes = useQuery({ queryKey: ['fixes', 'waiting'], queryFn: () => fetchFixes({ status: 'waiting' }), retry: false })
  const attention = useQuery({ queryKey: ['attention'], queryFn: () => fetchAttention(), retry: false })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ name: string; why: string }[]>([])

  const list = fixes.data?.fixes ?? []
  const chosen = list.filter((f) => picked.has(f.fix_id))
  const releases = (attention.data?.items ?? []).filter((i) => i.kind === 'release_waiting')

  const sentence = (fs: Fix[]) =>
    `Send these ${fs.length} fixes to their groups’ computers? ${fs.map((f) => `${f.workflow_name} → ${f.group_name} (${f.computers} computer${f.computers === 1 ? '' : 's'})`).join('; ')}. Each goes out at that computer’s next sync, and you can undo each one here.`

  async function deployAll() {
    setBusy(true)
    const bad: { name: string; why: string }[] = []
    const text = sentence(chosen)
    for (const f of chosen) {
      try {
        await deployFix(f.fix_id, text)
      } catch (e) {
        bad.push({ name: f.workflow_name, why: errorMessage(e) })
      }
    }
    setFailed(bad)
    setPicked(new Set(chosen.filter((f) => bad.some((b) => b.name === f.workflow_name)).map((f) => f.fix_id)))
    setConfirm(false)
    setBusy(false)
    for (const k of ['attention', 'fixes', 'fleet']) qc.invalidateQueries({ queryKey: [k] })
  }

  return (
    <div className="space-y-10">
      {fixes.isPending ? (
        <div className="space-y-3"><Skeleton className="h-44 rounded-xl" /><Skeleton className="h-44 rounded-xl" /></div>
      ) : fixes.isError ? (
        <ErrorBlock title="We could not load the fixes waiting for you." error={fixes.error} onRetry={() => fixes.refetch()} />
      ) : list.length === 0 ? (
        <p className="text-sm text-zinc-300">No fixes waiting. When a workflow breaks and someone lets an AI repair it, the fix appears here.</p>
      ) : (
        <div className="space-y-4">
          {failed.length > 0 && (
            <div role="alert" className="rounded-lg border border-red-500/25 bg-red-500/[0.06] p-3 text-sm text-red-100">
              <p>These fixes could not be deployed:</p>
              <ul className="mt-1 list-disc pl-5">{failed.map((f) => <li key={f.name}>{f.name}: {f.why}</li>)}</ul>
            </div>
          )}
          {list.map((f, i) => (
            <FixCard
              key={f.fix_id}
              fix={f}
              primary={i === 0 && picked.size === 0}
              selectable
              selected={picked.has(f.fix_id)}
              onSelect={(v) => setPicked((p) => { const n = new Set(p); if (v) n.add(f.fix_id); else n.delete(f.fix_id); return n })}
            />
          ))}
        </div>
      )}

      <section aria-labelledby="rel-h" className="space-y-3">
        <h2 id="rel-h" className="text-sm font-semibold text-zinc-100">Waiting for release</h2>
        {attention.isPending ? (
          <Skeleton className="h-16" />
        ) : attention.isError ? (
          <ErrorBlock title="We could not load what is waiting for release." error={attention.error} onRetry={() => attention.refetch()} />
        ) : releases.length === 0 ? (
          <p className="text-sm text-zinc-400">Nothing is waiting for release.</p>
        ) : (
          <ul className="space-y-3">{releases.map((r) => <ReleaseItem key={r.id} item={r} groupName={r.group?.name ?? null} />)}</ul>
        )}
      </section>

      {chosen.length > 0 && (
        <div role="region" aria-label="Selected fixes" className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-3 border-t border-white/10 bg-[#0d0f12] px-4 py-3 sm:-mx-6 sm:px-6">
          <p className="flex-1 text-sm text-zinc-200">{chosen.length} fix{chosen.length === 1 ? '' : 'es'} selected</p>
          <Button className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" onClick={() => setConfirm(true)}>
            Deploy {chosen.length} fix{chosen.length === 1 ? '' : 'es'}
          </Button>
          <Button variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => setPicked(new Set())}>Clear</Button>
        </div>
      )}
      <ConfirmSheet
        open={confirm}
        onOpenChange={setConfirm}
        title={`Deploy ${chosen.length} fixes?`}
        sentence={sentence(chosen)}
        confirmLabel="Yes, deploy"
        pending={busy}
        onConfirm={() => void deployAll()}
      />
    </div>
  )
}
