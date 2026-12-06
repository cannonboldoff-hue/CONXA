'use client'

import { StatusBand } from '@/components/admin/StatusBand'
import { AttentionList } from './AttentionList'
import { useRange } from './useRange'

export function OverviewPage() {
  const [range] = useRange()
  return (
    <div className="mx-auto w-full max-w-5xl space-y-10 px-4 py-8 sm:px-6">
      <StatusBand range={range} />
      <AttentionList />
    </div>
  )
}
