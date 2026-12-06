'use client'

import { useEffect, useState } from 'react'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ago } from '@/lib/ago'

/** One refresh for the whole page: refetches every active query. */
export function RefreshButton() {
  const qc = useQueryClient()
  const fetching = useIsFetching() > 0
  const [, tick] = useState(0)
  const [announce, setAnnounce] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(id)
  }, [])
  // Announce only the change to "Updated just now", not every 30 s tick.
  useEffect(() => { if (!fetching) setAnnounce((n) => n + 1) }, [fetching])

  const newest = qc.getQueryCache().findAll({ type: 'active' }).reduce((m, q) => Math.max(m, q.state.dataUpdatedAt), 0)
  const label = newest ? `Updated ${ago(newest)}` : ''

  return (
    <div className="flex items-center gap-2">
      {label && (
        <span key={announce} role="status" className="hidden text-[11px] text-zinc-500 md:inline">{label}</span>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Refresh this page"
        onClick={() => qc.invalidateQueries({ refetchType: 'active' })}
        className="min-h-11 text-zinc-400 hover:bg-white/[0.06] hover:text-white md:min-h-7"
      >
        <RefreshCw className={fetching ? 'motion-safe:animate-spin' : ''} aria-hidden />
        <span className="hidden lg:inline">Refresh</span>
      </Button>
    </div>
  )
}
