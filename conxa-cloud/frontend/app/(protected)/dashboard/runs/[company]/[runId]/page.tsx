'use client'

import { use, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { fetchTrackingRun } from '@/api/workflowsApi'

// Old run links: look the run up, then go to its new address under Workflows.
export default function Route({ params }: { params: Promise<{ company: string; runId: string }> }) {
  const { company, runId } = use(params)
  const router = useRouter()
  useEffect(() => {
    fetchTrackingRun(decodeURIComponent(company), decodeURIComponent(runId))
      .then((r) => router.replace(`/workflows/-/${encodeURIComponent(r.workflow_id)}/runs/${encodeURIComponent(runId)}`))
      .catch(() => router.replace('/workflows'))
  }, [company, runId, router])
  return <p className="p-6 text-sm text-zinc-400" role="status">Opening the run…</p>
}
