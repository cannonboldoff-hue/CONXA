'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { fetchFixes, undoFix, type Fix } from '@/api/adminApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { rangeWord, useRange } from '@/dashboard/useRange'
import { errorMessage } from '@/lib/apiBase'

const OUTCOME: Record<Fix['outcome'], string> = { waiting: 'Waiting', deployed: 'Deployed', rejected: 'Rejected', rolled_back: 'Rolled back' }
const SELECT = 'h-11 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-sm text-zinc-100 md:h-9'

function when(ms: number | null) {
  return ms ? new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—'
}

export function HistoryTab() {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const qc = useQueryClient()
  const [range] = useRange()
  const workflow = search.get('workflow') ?? ''
  const group = search.get('group') ?? ''
  const outcome = search.get('outcome') ?? ''
  const [undoing, setUndoing] = useState<Fix | null>(null)
  const [error, setError] = useState<string | null>(null)

  const q = useQuery({
    queryKey: ['fixes', 'history', workflow, group, outcome],
    queryFn: () => fetchFixes({ status: 'history', workflow, group, outcome }),
    retry: false,
  })
  const all = useQuery({ queryKey: ['fixes', 'history', '', '', ''], queryFn: () => fetchFixes({ status: 'history' }), retry: false })

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(search.toString())
    if (v) p.set(k, v)
    else p.delete(k)
    router.replace(`${pathname}?${p.toString()}`, { scroll: false })
  }
  const undo = useMutation({
    mutationFn: (f: Fix) => undoFix(f.fix_id, `Undo the fix to ${f.workflow_name}`),
    onSuccess: () => {
      setUndoing(null)
      toast.success('Undone.')
      for (const k of ['fixes', 'attention', 'fleet']) qc.invalidateQueries({ queryKey: [k] })
    },
    onError: (e) => setError(errorMessage(e)),
  })

  const rows = q.data?.fixes ?? []
  const names = new Map<string, string>()
  const groups = new Map<string, string>()
  for (const f of all.data?.fixes ?? []) { names.set(f.skill_slug, f.workflow_name); groups.set(f.group_id, f.group_name) }
  const filtered = !!(workflow || group || outcome)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-3">
        <select aria-label="Workflow" className={SELECT} value={workflow} onChange={(e) => set('workflow', e.target.value)}>
          <option value="">All workflows</option>
          {[...names].map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </select>
        <select aria-label="Group" className={SELECT} value={group} onChange={(e) => set('group', e.target.value)}>
          <option value="">All groups</option>
          {[...groups].map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </select>
        <select aria-label="Outcome" className={SELECT} value={outcome} onChange={(e) => set('outcome', e.target.value)}>
          <option value="">All outcomes</option>
          <option value="deployed">Deployed</option>
          <option value="rejected">Rejected</option>
          <option value="rolled_back">Rolled back</option>
        </select>
      </div>

      {q.isPending ? (
        <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : q.isError ? (
        <ErrorBlock title="We could not load the fix history." error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-zinc-300">{filtered ? 'No fixes match these filters.' : 'No fixes yet. Fixes you deploy or reject are listed here.'}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-left text-sm">
              <thead className="text-xs text-zinc-400">
                <tr>
                  {['When', 'Workflow', 'What broke', 'Allowed the AI', 'Decided by', 'Versions', 'Outcome', ''].map((h, i) => (
                    <th key={i} scope="col" className="py-2 pr-4 font-medium">{h || <span className="sr-only">Actions</span>}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {rows.map((f) => (
                  <tr key={f.fix_id}>
                    <td className="whitespace-nowrap py-3 pr-4 text-zinc-300">{when(f.decided_at ?? f.created_at)}</td>
                    <td className="py-3 pr-4">
                      <Link className="text-zinc-100 hover:underline" href={`/workflows/${encodeURIComponent(f.group_id)}/${encodeURIComponent(f.skill_slug)}`}>{f.workflow_name}</Link>
                    </td>
                    <td className="max-w-64 truncate py-3 pr-4 text-zinc-300" title={f.words.what_broke}>{f.words.what_broke}</td>
                    <td className="py-3 pr-4 text-zinc-300">{f.allowed_by.name}</td>
                    <td className="py-3 pr-4 text-zinc-300">{f.decided_by ?? '—'}</td>
                    <td className="whitespace-nowrap py-3 pr-4 tabular-nums text-zinc-300">v{f.base_version} → v{f.version}</td>
                    <td className="py-3 pr-4 text-zinc-100">{OUTCOME[f.outcome]}</td>
                    <td className="py-3 text-right">
                      {f.can_undo && (
                        <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-7" onClick={() => { setError(null); setUndoing(f) }}>Undo…</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {q.data?.totals && (
            <p className="text-sm text-zinc-400">
              {q.data.totals.fixes} fixes {rangeWord(range)}. {q.data.totals.held} held on their next run. {q.data.totals.rolled_back} were undone.
            </p>
          )}
        </>
      )}

      <ConfirmSheet
        open={!!undoing}
        onOpenChange={(o) => { if (!o) setUndoing(null) }}
        title="Undo this fix?"
        sentence={undoing ? `Undo the fix to ${undoing.workflow_name}? Its computers go back to v${undoing.base_version} at their next sync.` : ''}
        confirmLabel="Undo fix"
        pending={undo.isPending}
        error={error}
        onConfirm={() => undoing && undo.mutate(undoing)}
      />
    </div>
  )
}
