import { Suspense } from 'react'
import { ConnectDevicePage } from '@/ConnectDevicePage'

export const metadata = { title: 'Connect a computer', robots: { index: false } }

export default function ConnectRoute() {
  return (
    <Suspense>
      <ConnectDevicePage />
    </Suspense>
  )
}
