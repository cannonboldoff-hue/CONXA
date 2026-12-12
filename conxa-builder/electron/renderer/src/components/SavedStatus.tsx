import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { workflowVersions } from '@/api/workflowsApi'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const GIVE_UP_MS = 90 * 1000
// Since when each workflow has had unsaved work, kept outside the component so leaving and returning to the page does
// not start the count again (UX-13: "this can take a minute" stayed for eight).
const unsavedSince = new Map<string, number>()

function when(at: number | null): string {
  return at ? new Date(at * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''
}

/** Next to a workflow's title: whether its latest work is saved to the company copy, and a quiet list of earlier saves.
 * Nobody has to touch it. Saving itself is automatic (the sync in the sidebar footer). */
export function SavedStatus({ workflowId }: { workflowId: string }) {
  const q = useQuery({ queryKey: ['workflow-versions', workflowId], queryFn: () => workflowVersions(workflowId), refetchInterval: 10_000, retry: false })
  const data = q.data
  useEffect(() => {
    if (!data || data.saved || !data.tracked) unsavedSince.delete(workflowId)
    else if (!unsavedSince.has(workflowId)) {
      unsavedSince.set(workflowId, Date.now())
      // Not every change asks for a save: without this it waits for the five-minute one (UX-13).
      if (!data.offline) window.dispatchEvent(new Event('conxa:sync-now'))
    }
  }, [data, workflowId])
  if (!data || !data.tracked) return null

  const since = unsavedSince.get(workflowId)
  const stuck = since !== undefined && Date.now() - since > GIVE_UP_MS
  const text = data.saved
    ? 'Saved'
    : data.offline
      ? 'Will save when back online'
      : stuck
        ? "Saved on this computer. Not in the cloud yet; we'll keep trying."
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
