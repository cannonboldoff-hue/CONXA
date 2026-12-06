import { Suspense } from 'react'
import { WorkflowPage } from '@/workflows/WorkflowPage'

export default async function Route({ params }: { params: Promise<{ group: string; workflow: string }> }) {
  const { group, workflow } = await params
  return (
    <Suspense fallback={null}>
      <WorkflowPage groupParam={decodeURIComponent(group)} skillSlug={decodeURIComponent(workflow)} />
    </Suspense>
  )
}
