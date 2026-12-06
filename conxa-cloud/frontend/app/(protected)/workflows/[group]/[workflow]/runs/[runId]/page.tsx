import { Suspense } from 'react'
import { RunRoute } from '@/workflows/RunRoute'

export default async function Route({ params }: { params: Promise<{ group: string; workflow: string; runId: string }> }) {
  const { group, workflow, runId } = await params
  return (
    <Suspense fallback={null}>
      <RunRoute groupParam={decodeURIComponent(group)} skillSlug={decodeURIComponent(workflow)} runId={decodeURIComponent(runId)} />
    </Suspense>
  )
}
