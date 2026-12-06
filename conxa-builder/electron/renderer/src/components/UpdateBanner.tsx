import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { useUpdater } from '@/hooks/useUpdater'
import { useBrowserStore } from '@/store/browserStore'
import { useRunStore } from '@/store/runStore'

/** A calm strip when a newer Conxa exists. "Later" hides it for this session; it is never in the way of work:
 * the update installs only once no run, recording or test is going. */
export function UpdateBanner({ onLater }: { onLater: () => void }) {
  const { status, startDownload, install } = useUpdater()
  const browserBusy = useBrowserStore((b) => b.run !== null || b.flow !== null)
  const running = useRunStore((r) => r.active?.status === 'running')
  const busy = browserBusy || running
  const downloaded = status.phase === 'downloaded'

  useEffect(() => {
    if (downloaded && !busy) install()
  }, [downloaded, busy, install])

  return (
    <div role="status" className="flex shrink-0 items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-base)] px-4 py-1.5 text-xs text-[var(--text-secondary)]">
      <span className="min-w-0 flex-1">
        {downloaded
          ? busy
            ? 'The new version is ready. It installs when your current work ends.'
            : 'Installing and restarting…'
          : status.phase === 'downloading'
            ? `Downloading the new version… ${Math.round(status.percent)}%`
            : status.phase === 'error'
              ? `The update did not download. ${status.message}`
              : 'A new version of Conxa is ready.'}
      </span>
      {(status.phase === 'idle' || status.phase === 'error') && (
        <Button size="sm" variant="brand" onClick={startDownload}>
          {status.phase === 'error' ? 'Try again' : 'Restart and update'}
        </Button>
      )}
      {!downloaded && status.phase !== 'downloading' && (
        <Button size="sm" variant="ghost" onClick={onLater}>
          Later
        </Button>
      )}
    </div>
  )
}
