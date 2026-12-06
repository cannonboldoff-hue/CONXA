import { Suspense } from 'react'
import { GroupPage } from '@/workflows/GroupPage'

export default async function Route({ params }: { params: Promise<{ group: string }> }) {
  const { group } = await params
  return (
    <Suspense fallback={null}>
      <GroupPage groupId={decodeURIComponent(group)} />
    </Suspense>
  )
}
