'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { decideGroup, fetchApprovals, rejectVersion } from '@/api/accessApi'
import { releaseVersion } from '@/api/workflowsApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/product/ProductPrimitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/apiBase'

/** "Reject" asks for a reason first: the Builder sees it. */
function Decision({
  approveLabel,
  disabled,
  onApprove,
  onReject,
}: {
  approveLabel: string
  disabled?: string
  onApprove: () => void
  onReject: (reason: string) => void
}) {
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  if (rejecting) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-72"
          aria-label="Reason"
          placeholder="Why not? The Builder will see this."
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <Button size="sm" variant="destructive" disabled={!reason.trim()} onClick={() => onReject(reason.trim())}>
          Reject
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>
          Cancel
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={Boolean(disabled)} onClick={onApprove}>
        {approveLabel}
      </Button>
      <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
        Reject…
      </Button>
      {disabled ? <span className="text-xs text-zinc-500">{disabled}</span> : null}
    </div>
  )
}

export function ApprovalsPage() {
  const client = useQueryClient()
  const q = useQuery({ queryKey: ['approvals'], queryFn: fetchApprovals, refetchInterval: 30_000 })
  const act = useMutation({
    mutationFn: (work: () => Promise<unknown>) => work(),
    onSuccess: () => client.invalidateQueries(),
    onError: (error) => toast.error(errorMessage(error)),
  })

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Approvals" description="Nothing goes to customers until you approve it." />
      <main className="flex w-full max-w-5xl flex-col gap-4 px-4 py-4 sm:px-6">
        {q.isLoading ? (
          <LoadingState />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} />
        ) : !q.data?.total ? (
          <EmptyState title="Nothing is waiting" description="New groups and workflow versions show up here." />
        ) : (
          <>
            {q.data.groups.map((group) => (
              <section key={group.group_id} className="rounded-lg border border-white/8 bg-white/[0.03] p-4">
                <Badge variant="outline">{group.is_rename ? 'New group name' : 'New group'}</Badge>
                <p className="my-2 text-sm font-medium text-white">
                  {group.is_rename ? `${group.group_name} → ${group.pending_name}` : group.group_name}
                </p>
                <Decision
                  approveLabel="Approve group"
                  onApprove={() => act.mutate(() => decideGroup(group.group_id, 'approve'))}
                  onReject={(reason) => act.mutate(() => decideGroup(group.group_id, 'reject', reason))}
                />
              </section>
            ))}
            {q.data.versions.map((v) => (
              <section key={`${v.skill_slug}@${v.version}`} className="rounded-lg border border-white/8 bg-white/[0.03] p-4">
                <Badge variant="outline">{v.is_revision ? 'Change to a live workflow' : 'New workflow'}</Badge>
                <p className="mt-2 text-sm font-medium text-white">
                  {v.workflow_name} · version {v.version}
                </p>
                <p className="text-xs text-zinc-500">
                  {v.group_name || 'Default'} · from {v.submitted_by}
                  {v.live_version ? ` · live now: ${v.live_version}` : ''}
                  {v.tests_passed ? ' · test passed' : ' · no passing test reported'}
                </p>
                <p className="my-2 text-sm text-zinc-300">{v.release_notes}</p>
                <p className="mb-2 text-xs">
                  <Link
                    className="underline"
                    href={`/packages/groups/${encodeURIComponent(v.group_id)}/workflows/${encodeURIComponent(v.skill_slug)}`}
                  >
                    See what changed
                  </Link>
                </p>
                <Decision
                  approveLabel="Approve and release"
                  disabled={v.group_status === 'approved' ? undefined : 'Approve the group first.'}
                  onApprove={() => act.mutate(() => releaseVersion(v.skill_slug, v.version))}
                  onReject={(reason) => act.mutate(() => rejectVersion(v.skill_slug, v.version, reason))}
                />
              </section>
            ))}
          </>
        )}
      </main>
    </div>
  )
}
