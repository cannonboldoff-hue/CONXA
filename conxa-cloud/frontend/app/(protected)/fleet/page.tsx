import { Suspense } from 'react'
import { FleetPage } from '@/FleetPage'

export default function FleetRoute() {
  return (
    <Suspense fallback={null}>
      <FleetPage />
    </Suspense>
  )
}
