import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { downloadWorkflows } from '@/api/myWorkflowsApi'
import { accessMe, syncNow, syncResolve, type SyncResult } from '@/api/accessApi'
import { Button } from '@/components/ui/button'
import { allowedModes, syncAgo } from '@/lib/shellMode'
import { cn } from '@/lib/utils'
import type { LegalStatus } from '@/pages/LegalGateScreen'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const EVERY_MS = 5 * 60 * 1000
const FOCUS_RESYNC_MS = 15 * 60 * 1000

/** One line in the sidebar saying whether this computer's work is in step with the company's,
 * plus the one question sync ever asks: which copy to keep after two people changed the same thing. */
export function SyncStatus({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient()
  // Nothing syncs before the person has accepted the terms and been let in.
  const me = useQuery({ queryKey: ['access-me'], queryFn: accessMe, retry: false, staleTime: 60_000 }).data
  const legal = queryClient.getQueryData<LegalStatus>(['legal-status'])
  const allowed =
    !!me && me.status !== 'revoked' && allowedModes(me).length > 0 && (!window.conxa.isPackaged || legal?.accepted === true)
  const [result, setResult] = useState<SyncResult | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)
  const [lastAt, setLastAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [pulling, setPulling] = useState(false)
  const [problem, setProblem] = useState('')

  const going = useRef(false)
  const again = useRef(false)
  const run = useCallback(async function sync() {
    // Asked while one is going: what changed may already be behind it, so one more follows (UX-13).
    if (going.current) {
      again.current = true
      return
    }
    going.current = true
    setProgress({ done: 0, total: 0 })
    try {
      const next = await syncNow()
      if (next.state !== 'busy') setResult(next)
      if (next.state === 'done') setLastAt(next.last_at ?? Date.now())
      // Roles and groups can have changed since the last sync: re-read them so a tab appears or goes at once.
      if (next.state === 'done') void queryClient.invalidateQueries({ queryKey: ['access-me'] })
      // A sync also learns which approved workflows the admin released: refresh the sidebar's notes (BUG-02).
      if (next.state === 'done') {
        void queryClient.invalidateQueries({ queryKey: ['lifecycles'] })
        void queryClient.invalidateQueries({ queryKey: ['lifecycle'] })
      }
      if (next.downloaded) void queryClient.invalidateQueries()
    } catch {
      setResult({ state: 'offline' })
    } finally {
      going.current = false
      setProgress(null)
      if (again.current) {
        again.current = false
        void sync()
      }
    }
  }, [queryClient])

  // The button also downloads the workflows shared with this person; the timed sync leaves that to My workflows.
  const syncAll = async () => {
    setPulling(true)
    setProblem('')
    try {
      await run()
      const got = await downloadWorkflows(queryClient)
      queryClient.setQueryData(['my-workflows'], got)
      setProblem(got.problem)
    } catch {
      setProblem("Your workflows couldn't be downloaded. Try again.")
    } finally {
      setPulling(false)
    }
  }

  useEffect(() => {
    if (!allowed) return
    const unsubscribe = window.conxa.onEvent((event) => {
      if (event.phase === 'sync_progress') setProgress({ done: Number(event.done), total: Number(event.total) })
    })
    // Background save: another part of the app asks for a sync after the person's work changed.
    const onAsk = () => void run()
    window.addEventListener('conxa:sync-now', onAsk)
    void run()
    const timer = setInterval(() => void run(), EVERY_MS)
    const tick = setInterval(() => setNow(Date.now()), 60_000) // keeps "N min ago" honest
    // Back to the window after a long time away: catch up.
    let hiddenAt = document.hidden ? Date.now() : 0
    const onVisible = () => {
      if (document.hidden) hiddenAt = Date.now()
      else if (hiddenAt && Date.now() - hiddenAt > FOCUS_RESYNC_MS) void run()
      if (!document.hidden) hiddenAt = 0
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      unsubscribe()
      window.removeEventListener('conxa:sync-now', onAsk)
      clearInterval(timer)
      clearInterval(tick)
    }
  }, [run, allowed])

  if (!allowed) return null
  const conflicts = result?.conflicts ?? []
  const busy = pulling || progress !== null
  const label = progress
    ? progress.total
      ? `Syncing ${progress.done} of ${progress.total}…`
      : 'Syncing…'
    : problem
      ? problem
      : result?.state === 'offline'
      ? "Couldn't reach the cloud. Using what's on this computer."
      : conflicts.length
        ? `${conflicts.length} item${conflicts.length === 1 ? '' : 's'} changed by two people. Click to choose which to keep.`
        : result?.name_clash?.length
          ? 'Two workflows share a name. Rename one so it can sync.'
        : result?.failed?.length
          ? "Some items didn't sync. We'll try again."
          : result
            ? `Up to date · ${syncAgo(lastAt ?? now, now)}`
            : ''
  async function choose(bundleId: string, keep: 'mine' | 'theirs') {
    await syncResolve(bundleId, keep)
    await queryClient.invalidateQueries()
    await run()
  }

  return (
    <>
      <div className={cn('flex items-center gap-1 pt-1 text-xs text-[#8e8e8e]', !compact && 'px-2.5')}>
        {!compact &&
          (conflicts.length ? (
            <button type="button" className="min-w-0 flex-1 text-left hover:text-[#e8e6e3]" onClick={() => setOpen(true)}>
              {label}
            </button>
          ) : (
            // The whole sentence: a cut-off one cannot be acted on (T-UX-10).
            <span className="min-w-0 flex-1 break-words" role="status">{label}</span>
          ))}
        <button
          type="button"
          aria-label="Sync with the cloud"
          title="Sync workflows and groups with the cloud"
          disabled={busy}
          className="flex shrink-0 items-center gap-1 rounded border border-white/10 px-2 py-1 text-[#e8e6e3] hover:bg-white/[0.06] disabled:opacity-60"
          onClick={() => void syncAll()}
        >
          <RefreshCw className={cn('size-3', busy && 'animate-spin')} />
          {!compact && 'Sync now'}
        </button>
      </div>
      <Dialog open={open && conflicts.length > 0} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Two people changed the same thing</DialogTitle>
            <DialogDescription>
              You now see your company's copy. Yours is saved on this computer until you choose.
            </DialogDescription>
          </DialogHeader>
          {conflicts.map((c) => (
            <div key={c.bundle_id} className="rounded-md border border-border p-3">
              <p className="text-sm font-medium">{c.name}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="brand" onClick={() => void choose(c.bundle_id, 'mine')}>
                  Use mine
                </Button>
                <Button size="sm" onClick={() => void choose(c.bundle_id, 'theirs')}>
                  Keep theirs
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDetail(detail === c.bundle_id ? null : c.bundle_id)}>
                  {detail === c.bundle_id ? 'Hide details' : 'Details'}
                </Button>
              </div>
              {detail === c.bundle_id && (
                <ul className="mt-2 text-xs text-muted-foreground">
                  {c.changed.map((path) => (
                    <li key={path}>{path}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </DialogContent>
      </Dialog>
    </>
  )
}
