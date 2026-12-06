'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle } from 'lucide-react'
import { toast } from 'sonner'
import { fetchComputers, signOutComputer, type ComputerRow } from '@/api/adminApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { ToneIcon } from '@/components/admin/StatusWord'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ago } from '@/lib/ago'
import { errorMessage } from '@/lib/apiBase'
import { toneStyle, type Tone } from '@/lib/tone'

const PAGE = 25
const SELECT = 'h-11 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-sm text-zinc-100 md:h-9'

function stateOf(c: ComputerRow): { word: string; tone: Tone } {
  if (c.status === 'signed_out') return { word: 'Signed out', tone: 'neutral' }
  return c.online ? { word: 'Online', tone: 'good' } : { word: 'Offline', tone: 'warn' }
}

export function ComputersTab() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['computers'], queryFn: fetchComputers, retry: false })
  const [status, setStatus] = useState('')
  const [version, setVersion] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [target, setTarget] = useState<ComputerRow | null>(null)
  const [error, setError] = useState<string | null>(null)

  const out = useMutation({
    mutationFn: (c: ComputerRow) => signOutComputer(c.computer_id),
    onSuccess: () => {
      setTarget(null)
      toast.success('Signed out.')
      qc.invalidateQueries({ queryKey: ['computers'] })
      qc.invalidateQueries({ queryKey: ['fleet'] })
      qc.invalidateQueries({ queryKey: ['entitlements'] })
    },
    onError: (e) => setError(errorMessage(e)),
  })

  const rows = useMemo(() => q.data?.computers ?? [], [q.data])
  const versions = useMemo(() => [...new Set(rows.map((r) => r.app_version))].sort(), [rows])
  const list = rows.filter((r) => (!status || r.status === status) && (!version || r.app_version === version))

  if (q.isPending) return <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>
  if (q.isError || !q.data) return <ErrorBlock title="We could not load your computers." error={q.error} onRetry={() => q.refetch()} />

  const { used, limit } = q.data
  const full = limit !== null && used >= limit

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-zinc-200 tabular-nums">{limit === null ? `${used} computers.` : `${used} of ${limit} computers in use.`}</p>
        <p className="mt-1 text-xs text-zinc-400">Signing a computer out frees its place. If that person opens Conxa on it again, it takes a place again. To keep someone off, remove them in Approvals.</p>
        {full && (
          <p role="status" className="mt-2 flex items-start gap-2 text-sm text-amber-200">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              You have used all your computers. A new computer cannot sign in until you sign one out here or change your plan.{' '}
              <Link href="/usage#billing" className="underline underline-offset-2">Change plan</Link>
            </span>
          </p>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-zinc-300">No computers yet. When someone signs in to Conxa, their computer appears here.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            <select aria-label="Status" className={SELECT} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="stale">Not seen lately</option>
              <option value="signed_out">Signed out</option>
            </select>
            <select aria-label="Conxa version" className={SELECT} value={version} onChange={(e) => setVersion(e.target.value)}>
              <option value="">All versions</option>
              {versions.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          {list.length === 0 ? (
            <p className="text-sm text-zinc-300">No computers match these filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-left text-sm">
                <thead className="text-xs text-zinc-400">
                  <tr>
                    {['Computer', 'Signed in', 'Conxa version', 'Last seen', 'State', ''].map((h, i) => (
                      <th key={i} scope="col" className="py-2 pr-4 font-medium">{h || <span className="sr-only">Actions</span>}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8">
                  {list.slice(0, shown).map((c) => {
                    const s = stateOf(c)
                    return (
                      <tr key={c.computer_id}>
                        <td className="py-3 pr-4 text-zinc-100">{c.name}</td>
                        <td className="py-3 pr-4">
                          <p className="text-zinc-200">{c.person?.name ?? '—'}</p>
                          {c.person && <p className="text-[11px] text-zinc-500">{c.person.email}</p>}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-zinc-300">{c.app_version}</td>
                        <td className="whitespace-nowrap py-3 pr-4 text-zinc-300">{ago(c.last_seen)}</td>
                        <td className="py-3 pr-4">
                          <span className={`inline-flex items-center gap-1.5 ${toneStyle(s.tone).text}`}><ToneIcon tone={s.tone} className="size-4" />{s.word}</span>
                        </td>
                        <td className="py-3 text-right">
                          {c.status !== 'signed_out' && (
                            <Button variant="ghost" size="sm" className="min-h-11 text-red-300 sm:min-h-7" onClick={() => { setError(null); setTarget(c) }}>
                              Sign out this computer…
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {list.length > shown && (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={() => setShown((n) => n + PAGE)}>Load more</Button>
          )}
        </>
      )}

      <ConfirmSheet
        open={!!target}
        onOpenChange={(o) => { if (!o) setTarget(null) }}
        title="Sign out this computer?"
        sentence={target ? `Sign out ${target.name}? ${target.person?.name ?? 'The person'} will need to sign in again on it, and its place is freed for another computer.` : ''}
        confirmLabel="Sign out"
        destructive
        pending={out.isPending}
        error={error}
        onConfirm={() => target && out.mutate(target)}
      />
    </div>
  )
}
