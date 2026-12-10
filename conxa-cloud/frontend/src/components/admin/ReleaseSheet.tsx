'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { fetchGroups, releaseVersion } from '@/api/workflowsApi'
import { errorMessage } from '@/lib/apiBase'
import { queryKeys } from '@/lib/queryKeys'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  skillSlug: string
  workflowName: string
  version: string
  /** Null when the version has no group yet: the admin then picks one. */
  groupName: string | null
  /** How many people can run workflows in that group, when known. */
  people?: number
  onDone?: () => void
}

/** Release one waiting version. The sentence names the workflow, version and group. */
export function ReleaseSheet({ open, onOpenChange, skillSlug, workflowName, version, groupName, people, onDone }: Props) {
  const qc = useQueryClient()
  const [pick, setPick] = useState('')
  const groups = useQuery({ queryKey: queryKeys.groups, queryFn: fetchGroups, enabled: open && !groupName })
  const choices = (groups.data?.groups ?? []).filter((g) => g.status !== 'deleted' && g.status !== 'rejected' && g.status !== 'pending')
  const [error, setError] = useState<string | null>(null)
  const release = useMutation({
    mutationFn: () => releaseVersion(skillSlug, version, groupName ? undefined : pick),
    onSuccess: () => {
      setError(null)
      onOpenChange(false)
      toast.success(`${workflowName} v${version} is released.`)
      for (const k of ['attention', 'workflows-summary', 'groups-summary', 'fleet']) qc.invalidateQueries({ queryKey: [k] })
      qc.invalidateQueries({ queryKey: queryKeys.skillPackVersions(skillSlug) })
      onDone?.()
    },
    onError: (e) => setError(errorMessage(e)),
  })
  const target = groupName ?? choices.find((g) => g.group_id === pick)?.group_name ?? 'the group you pick'
  return (
    <ConfirmSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`Release ${workflowName}?`}
      sentence={
        <div className="space-y-3">
          <p>
            Release {workflowName} v{version} to {target}?{' '}
            {groupName && typeof people === 'number'
              ? `${people} ${people === 1 ? 'person gets' : 'people get'} it on their computers at the next sync.`
              : 'Every computer in the group gets it at its next sync.'}
          </p>
          {!groupName && (
            <div>
              <label htmlFor="release-group" className="mb-1 block text-xs text-zinc-400">Which group gets it?</label>
              <select
                id="release-group"
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                className="h-11 w-full rounded-lg border border-white/10 bg-white/[0.03] px-3 text-sm text-zinc-100 md:h-9"
              >
                <option value="">Choose a group</option>
                {choices.map((g) => <option key={g.group_id} value={g.group_id}>{g.group_name}</option>)}
              </select>
            </div>
          )}
        </div>
      }
      confirmLabel="Release"
      pending={release.isPending}
      error={error}
      onConfirm={() => {
        if (!groupName && !pick) return setError('Pick which group gets this workflow.')
        release.mutate()
      }}
    />
  )
}
