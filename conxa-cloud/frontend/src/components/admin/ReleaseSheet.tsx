'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { fetchGroups, fetchReleaseDiff, fetchSkillPackVersions, releaseVersion } from '@/api/workflowsApi'
import { diffHeadline } from '@/lib/releaseState'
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
  // What changed against the version people have now, so the admin does not release blind (UX-09).
  const diff = useQuery({ queryKey: ['release-diff', skillSlug, version], queryFn: () => fetchReleaseDiff(skillSlug, version), enabled: open, retry: false })
  const changed = diff.data && diff.data.available ? diffHeadline(diff.data, diff.data.from_version) : null
  // What people's own answers during a run add to it: a step to skip, a popup to answer (BUG-52).
  const versions = useQuery({ queryKey: queryKeys.skillPackVersions(skillSlug), queryFn: () => fetchSkillPackVersions(skillSlug), enabled: open, retry: false })
  const notes = versions.data?.versions.find((v) => v.version === version)?.popup_notes ?? []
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
          {changed && <p className="text-sm text-zinc-400">What changed: {changed}. See the details in Versions.</p>}
          {/* A version nobody has released has no earlier copy to compare with yet; say so, not nothing (UX-09). */}
          {notes.map((n) => <p key={n} className="text-sm text-zinc-200">{n}</p>)}
          {!changed && !notes.length && diff.isFetched && <p className="text-sm text-zinc-400">What changed: nothing to compare yet. Its steps are in Versions.</p>}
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
