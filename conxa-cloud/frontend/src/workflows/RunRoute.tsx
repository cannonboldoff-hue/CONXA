'use client'

import { useWorkflowRow } from '@/workflows/useWorkflowRow'
import { RunDetailPage } from '@/dashboard/RunDetailPage'
import { useRange } from '@/dashboard/useRange'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import Link from 'next/link'

/** Finds the workflow row (for its `company`), then shows the run. */
export function RunRoute({ groupParam, skillSlug, runId }: { groupParam: string; skillSlug: string; runId: string }) {
  const [range] = useRange()
  const { row, isPending, isError, error, notFound, refetch } = useWorkflowRow(groupParam, skillSlug, range)
  if (isPending) return <div className="p-6"><Skeleton className="h-8 w-64" /><Skeleton className="mt-6 h-40" /></div>
  if (isError) return <div className="p-6"><ErrorBlock title="We could not load this run." error={error} onRetry={() => refetch()} /></div>
  if (notFound || !row) return <div className="space-y-2 p-6"><p className="text-sm text-zinc-300">We could not find this workflow. It may have been archived or moved.</p><Link href="/workflows" className="text-sm underline underline-offset-2">Back to Workflows</Link></div>
  return (
    <div className="h-full overflow-y-auto">
      <RunDetailPage company={row.company} runId={runId} groupId={row.group_id} skillSlug={skillSlug} />
    </div>
  )
}
