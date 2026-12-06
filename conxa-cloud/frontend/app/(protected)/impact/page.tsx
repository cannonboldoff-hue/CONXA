import { Suspense } from 'react'
import { ImpactPage } from '@/dashboard/ImpactPage'

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ImpactPage />
    </Suspense>
  )
}
