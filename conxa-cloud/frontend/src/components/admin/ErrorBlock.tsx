import { Button } from '@/components/ui/button'
import { ApiError, errorMessage } from '@/lib/apiBase'

/** What failed in plain words, the server's reason, a reference if there is one, and Retry. */
export function ErrorBlock({ title, error, onRetry }: { title: string; error?: unknown; onRetry?: () => void }) {
  const ref = error instanceof ApiError ? error.requestId : undefined
  return (
    <div role="alert" className="space-y-2 py-2">
      <p className="text-sm text-zinc-200">{title}</p>
      {error !== undefined && <p className="text-xs text-zinc-400">{errorMessage(error)}</p>}
      {ref && <p className="text-[11px] text-zinc-500">Reference: {ref}</p>}
      {onRetry && <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={onRetry}>Retry</Button>}
    </div>
  )
}
