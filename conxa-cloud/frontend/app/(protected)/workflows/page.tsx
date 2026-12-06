import { Suspense } from 'react'
import { GroupsPage } from '@/workflows/GroupsPage'

export default function Route() {
  return (
    <Suspense fallback={null}>
      <GroupsPage />
    </Suspense>
  )
}
