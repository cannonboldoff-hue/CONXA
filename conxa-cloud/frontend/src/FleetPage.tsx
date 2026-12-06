'use client'

import { useQuery } from '@tanstack/react-query'
import { fetchAttention } from '@/api/adminApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { TabBar, useActiveTab } from '@/components/layout/TabBar'
import { ComputersTab } from '@/fleet/ComputersTab'
import { HistoryTab } from '@/fleet/HistoryTab'
import { WaitingTab } from '@/fleet/WaitingTab'

const IDS = ['waiting', 'history', 'computers']

export function FleetPage() {
  const tab = useActiveTab(IDS)
  const counts = useQuery({ queryKey: ['attention'], queryFn: () => fetchAttention(), retry: false, refetchInterval: 60_000 }).data?.counts
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Fleet" description="Fixes waiting for you, what happened to past fixes, and your computers." />
      <div className="mx-auto w-full max-w-5xl px-4 pt-4 sm:px-6">
        <TabBar
          tabs={[
            { id: 'waiting', label: 'Waiting', count: counts?.fixes_waiting },
            { id: 'history', label: 'History' },
            { id: 'computers', label: 'Computers' },
          ]}
        />
      </div>
      <main id={`tab-${tab}`} className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
        {tab === 'waiting' ? <WaitingTab /> : tab === 'history' ? <HistoryTab /> : <ComputersTab />}
      </main>
    </div>
  )
}
