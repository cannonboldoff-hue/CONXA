import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { syncNow, syncResolve, type SyncResult } from '@/api/accessApi'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const EVERY_MS = 5 * 60 * 1000

/** One line in the sidebar saying whether this computer's work is in step with the company's,
 * plus the one question sync ever asks: which copy to keep after two people changed the same thing. */
export function SyncStatus() {
  const queryClient = useQueryClient()
  const [result, setResult] = useState<SyncResult | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)

  const run = useCallback(async () => {
    setProgress({ done: 0, total: 0 })
    try {
      const next = await syncNow()
      if (next.state !== 'busy') setResult(next)
      if (next.downloaded) void queryClient.invalidateQueries()
    } catch {
      setResult({ state: 'offline' })
    } finally {
      setProgress(null)
    }
  }, [queryClient])

  useEffect(() => {
    const unsubscribe = window.conxa.onEvent((event) => {
      if (event.phase === 'sync_progress') setProgress({ done: Number(event.done), total: Number(event.total) })
    })
    void run()
    const timer = setInterval(() => void run(), EVERY_MS)
    return () => {
      unsubscribe()
      clearInterval(timer)
    }
  }, [run])

  if (result?.state === 'off') return null
  const conflicts = result?.conflicts ?? []
  const label = progress
    ? progress.total
      ? `Syncing ${progress.done} of ${progress.total}…`
      : 'Syncing…'
    : result?.state === 'offline'
      ? 'Offline. Your work is saved here and will be sent later.'
      : conflicts.length
        ? `${conflicts.length} item${conflicts.length === 1 ? '' : 's'} changed by two people`
        : result?.failed?.length
          ? 'Some items did not sync. Click to try again.'
          : result
            ? 'Synced with your company'
            : ''
  if (!label) return null

  async function choose(bundleId: string, keep: 'mine' | 'theirs') {
    await syncResolve(bundleId, keep)
    await queryClient.invalidateQueries()
    await run()
  }

  return (
    <>
      <button
        type="button"
        className="block w-full truncate rounded px-2.5 pt-1 text-left text-xs text-[#8e8e8e] hover:text-[#e8e6e3]"
        onClick={() => (conflicts.length ? setOpen(true) : void run())}
      >
        {label}
      </button>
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
