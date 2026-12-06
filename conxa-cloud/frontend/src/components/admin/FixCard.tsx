'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'
import { deployFix, snoozeFix, undoFix, type Fix } from '@/api/adminApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ago } from '@/lib/ago'
import { errorMessage } from '@/lib/apiBase'
import { cn } from '@/lib/utils'

const UNDO_MS = 60_000

type Props = {
  fix: Fix
  onChanged?: () => void
  /** Only one cyan button per screen: pass false on every card but the first. */
  primary?: boolean
  selectable?: boolean
  selected?: boolean
  onSelect?: (v: boolean) => void
}

export function deploySentence(fix: Fix) {
  const n = fix.computers
  return n === 0
    ? `No computer in ${fix.group_name} has signed in yet; it will go out when one does.`
    : `Send this fix to the ${n} computer${n === 1 ? '' : 's'} in ${fix.group_name}? It goes out the next time each computer syncs, and you can undo it from Fleet.`
}

export function FixCard({ fix, onChanged, primary = true, selectable, selected, onSelect }: Props) {
  const qc = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const [phase, setPhase] = useState<'waiting' | 'deployed' | 'undone' | 'leaving' | 'gone'>('waiting')
  const [error, setError] = useState<string | null>(null)
  const n = fix.computers
  const sentence = deploySentence(fix)

  const refresh = () => {
    for (const k of ['attention', 'fixes', 'fleet']) qc.invalidateQueries({ queryKey: [k] })
    onChanged?.()
  }

  const deploy = useMutation({
    mutationFn: () => deployFix(fix.fix_id, sentence),
    onSuccess: () => { setConfirm(false); setError(null); setPhase('deployed') },
    onError: (e) => setError(errorMessage(e)),
  })
  const undo = useMutation({
    mutationFn: () => undoFix(fix.fix_id),
    onSuccess: () => { setPhase('undone'); refresh() },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const snooze = useMutation({
    mutationFn: () => snoozeFix(fix.fix_id),
    onSuccess: () => {
      setPhase('leaving')
      toast('Hidden for a day. It is still in Fleet → Waiting.')
      setTimeout(() => { setPhase('gone'); refresh() }, 150)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  // The Undo link stays for 60 seconds; after that the fix lives in Fleet → History.
  useEffect(() => {
    if (phase !== 'deployed') return
    const t = setTimeout(() => { setPhase('gone'); refresh() }, UNDO_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  if (phase === 'gone') return null

  const wfHref = `/workflows/${encodeURIComponent(fix.group_id)}/${encodeURIComponent(fix.skill_slug)}`
  const rows: [string, string][] = [
    ['What broke', fix.words.what_broke],
    ['Why', fix.words.why],
    ['How it was fixed', fix.words.how_fixed],
  ]

  return (
    <article
      aria-label={`Fix for ${fix.workflow_name}`}
      className={cn(
        'rounded-xl border border-white/10 bg-white/[0.03] p-5 motion-safe:transition-opacity motion-safe:duration-150',
        phase === 'leaving' && 'opacity-0',
      )}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-white/8 pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {selectable && (
            <Checkbox checked={!!selected} onCheckedChange={(v) => onSelect?.(v === true)} aria-label={`Select fix for ${fix.workflow_name}`} />
          )}
          <Link href={wfHref} className="truncate text-sm font-semibold text-zinc-100 hover:underline">{fix.workflow_name}</Link>
        </div>
        <p className="text-xs text-zinc-400">{fix.group_name} · {ago(fix.created_at)}</p>
      </header>

      {phase === 'deployed' || phase === 'undone' ? (
        <div role="status" className="flex flex-wrap items-center gap-3 pt-4 text-sm text-zinc-200">
          {phase === 'deployed' ? (
            <>
              <CheckCircle2 className="size-4 shrink-0 text-emerald-300" aria-hidden />
              <span>Deployed. {n} computer{n === 1 ? '' : 's'} will pick it up at their next sync.</span>
              <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-7" disabled={undo.isPending} onClick={() => undo.mutate()}>
                Undo
              </Button>
            </>
          ) : (
            <span>Undone. Nothing was sent.</span>
          )}
        </div>
      ) : (
        <>
          <dl className="space-y-3 pt-4">
            {rows.map(([k, v]) => (
              <div key={k} className="sm:flex sm:gap-4">
                <dt className="w-28 shrink-0 text-xs text-zinc-400">{k}</dt>
                <dd className="text-sm text-zinc-200">{v}</dd>
              </div>
            ))}
          </dl>
          {fix.held && (
            <p className="mt-4 text-xs text-zinc-400">
              Worked on the same step since the fix: {fix.held.worked} of {fix.held.runs} run{fix.held.runs === 1 ? '' : 's'}.
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2 border-t border-white/8 pt-4">
            <Button
              className={cn('min-h-11 sm:min-h-8', primary ? 'bg-cyan-400 text-black hover:bg-cyan-300' : '')}
              variant={primary ? 'default' : 'outline'}
              onClick={() => { setError(null); setConfirm(true) }}
              disabled={deploy.isPending}
            >
              {deploy.isPending ? 'Deploying…' : n === 0 ? 'Deploy fix' : `Deploy fix to ${n} computer${n === 1 ? '' : 's'}`}
            </Button>
            <Button variant="ghost" className="min-h-11 sm:min-h-8" asChild>
              <Link href={`${wfHref}?tab=versions&fix=${encodeURIComponent(fix.fix_id)}`}>See what changed</Link>
            </Button>
            <Button variant="ghost" className="min-h-11 sm:min-h-8" disabled={snooze.isPending} onClick={() => snooze.mutate()}>Not now</Button>
          </div>
        </>
      )}

      <ConfirmSheet
        open={confirm}
        onOpenChange={setConfirm}
        title="Deploy this fix?"
        sentence={sentence}
        confirmLabel="Yes, deploy"
        pending={deploy.isPending}
        error={error}
        onConfirm={() => deploy.mutate()}
      />
    </article>
  )
}
