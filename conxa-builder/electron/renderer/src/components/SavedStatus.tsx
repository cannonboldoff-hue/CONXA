import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { workflowVersions } from '@/api/workflowsApi'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const GIVE_UP_MS = 3 * 60 * 1000

function when(at: number | null): string {
  return at ? new Date(at * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''
}

/** Next to a workflow's title: whether its latest work is saved to the company copy, and a quiet list of earlier saves.
 * Nobody has to touch it. Saving itself is automatic (the sync in the sidebar footer). */
export function SavedStatus({ workflowId }: { workflowId: string }) {
  const q = useQuery({ queryKey: ['workflow-versions', workflowId], queryFn: () => workflowVersions(workflowId), refetchInterval: 10_000, retry: false })
  const unsavedSince = useRef<number | null>(null)
  const data = q.data
  useEffect(() => {
    unsavedSince.current = !data || data.saved || !data.tracked ? null : (unsavedSince.current ?? Date.now())
  }, [data])
  if (!data || !data.tracked) return null

  const stuck = unsavedSince.current !== null && Date.now() - unsavedSince.current > GIVE_UP_MS
  const text = data.saved
    ? 'Saved'
    : data.offline
      ? 'Will save when back online'
      : stuck
        ? "Still saving to the cloud. Your work is safe on this computer; we'll keep trying."
        : 'Saving… this can take a minute'
  const versions = data.versions.filter((v) => v.rev)

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-[var(--text-meta)] hover:bg-white/[0.04]" aria-label={`${text}. Earlier versions`}>
          {data.saved && <Check className="size-3" aria-hidden />}
          {text}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-2 text-xs">
        <p className="px-1 pb-1 font-medium text-[var(--text-primary)]">Versions</p>
        {versions.length === 0 ? (
          <p className="px-1 text-[var(--text-meta)]">Nothing saved to the cloud yet.</p>
        ) : (
          <ul className="space-y-0.5">
            {versions.map((v, i) => (
              <li key={v.rev} className="flex justify-between gap-2 px-1 text-[var(--text-secondary)]">
                <span>Saved copy {v.rev}{i === 0 ? ' (latest)' : ''}</span>
                <span className="text-[var(--text-meta)]">{when(v.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
