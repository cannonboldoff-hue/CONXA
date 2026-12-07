'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { fetchGroupsSummary, type GroupSummary } from '@/api/adminApi'
import { deleteGroup, fetchDeleteImpact, restoreGroup } from '@/api/accessApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { StatusWord } from '@/components/admin/StatusWord'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { RangePicker } from '@/dashboard/DashboardShell'
import { useRange } from '@/dashboard/useRange'
import { errorMessage } from '@/lib/apiBase'
import { GroupNameDialog } from '@/workflows/GroupNameDialog'

export function GroupsPage() {
  const qc = useQueryClient()
  const [range] = useRange()
  const q = useQuery({ queryKey: ['groups-summary', range], queryFn: () => fetchGroupsSummary(range), retry: false })
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<GroupSummary | null>(null)
  const [deleting, setDeleting] = useState<GroupSummary | null>(null)
  const [restoring, setRestoring] = useState<GroupSummary | null>(null)
  const [showDeleted, setShowDeleted] = useState(false)

  const restore = useMutation({
    mutationFn: (g: GroupSummary) => restoreGroup(g.group_id),
    onSuccess: () => { setRestoring(null); qc.invalidateQueries({ queryKey: ['groups-summary'] }); qc.invalidateQueries({ queryKey: ['groups'] }) },
  })

  const all = q.data?.groups ?? []
  const active = all.filter((g) => g.status !== 'deleted')
  const deleted = all.filter((g) => g.status === 'deleted')

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        title="Workflows"
        actions={
          <>
            <RangePicker />
            {q.isSuccess && (
              <Button
                variant={active.length === 0 ? 'default' : 'outline'}
                className={active.length === 0 ? 'min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8' : 'min-h-11 sm:min-h-8'}
                onClick={() => setCreating(true)}
              >
                Create a group
              </Button>
            )}
          </>
        }
      />
      <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {q.isPending ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>
        ) : q.isError ? (
          <ErrorBlock title="We could not load your groups." error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            {active.length === 0 ? (
              <div className="space-y-3 py-6">
                <p className="text-sm text-zinc-300">No groups yet. Create your first group, then give people access to it.</p>
                <Button className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" onClick={() => setCreating(true)}>Create a group</Button>
              </div>
            ) : (
              <>
                {(
                  <ul className="grid auto-rows-[190px] gap-5 sm:grid-cols-2 xl:grid-cols-3">
                    {active.map((g) => (
                      <li key={g.group_id} className="relative h-full">
                        <Link
                          href={`/workflows/${encodeURIComponent(g.group_id)}`}
                          className="folder-card group relative block h-full rounded-[10px] bg-white/10 outline-none motion-safe:transition-transform motion-safe:hover:-translate-y-0.5 hover:bg-white/20 focus-visible:bg-cyan-400"
                        >
                          <span aria-hidden className="folder-card-inner absolute inset-px rounded-[10px] bg-[#101317] group-hover:bg-[#171a1f] group-focus-visible:inset-[2px]" />
                          <span className="absolute left-4 top-0 flex h-[26px] items-center text-[0.6875rem] font-medium text-zinc-400">
                            {g.workflows} workflow{g.workflows === 1 ? '' : 's'}
                          </span>
                          <div className="folder-body relative flex h-full flex-col px-4 pb-4">
                            <p className="truncate pr-10 text-base font-semibold text-zinc-50">{g.name}</p>
                            <p className="mt-1 text-sm text-zinc-400">{g.people} {g.people === 1 ? 'person' : 'people'}</p>
                            <div className="mt-auto"><StatusWord word={g.word} count={g.word === 'needs_you' ? g.needs_you : undefined} /></div>
                          </div>
                        </Link>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="absolute right-2 top-7 size-11 md:size-8" aria-label={`Actions for ${g.name}`}><MoreHorizontal aria-hidden /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            <DropdownMenuItem onSelect={() => setRenaming(g)}>Rename…</DropdownMenuItem>
                            <DropdownMenuItem destructive onSelect={() => setDeleting(g)}>Delete group…</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => { void navigator.clipboard?.writeText(g.group_id); toast('Copied.') }}>Copy group ID</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {deleted.length > 0 && (
              <div>
                <button
                  type="button"
                  aria-expanded={showDeleted}
                  onClick={() => setShowDeleted((v) => !v)}
                  className="min-h-11 text-sm text-zinc-400 underline underline-offset-2 hover:text-zinc-100 md:min-h-0"
                >
                  {showDeleted ? 'Hide' : 'Show'} deleted groups ({deleted.length})
                </button>
                {showDeleted && (
                  <ul className="mt-3 space-y-2 opacity-70">
                    {deleted.map((g) => (
                      <li key={g.group_id} className="flex items-center justify-between gap-3 rounded-lg border border-white/8 px-4 py-3">
                        <span className="text-sm text-zinc-300">{g.name}</span>
                        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-7" onClick={() => setRestoring(g)}>Restore group</Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </main>

      <GroupNameDialog mode="create" open={creating} onOpenChange={setCreating} />
      {renaming && <GroupNameDialog mode="rename" open groupId={renaming.group_id} currentName={renaming.name} onOpenChange={(o) => { if (!o) setRenaming(null) }} />}
      {deleting && <DeleteGroupDialog group={deleting} onClose={() => setDeleting(null)} />}
      <ConfirmSheet
        open={!!restoring}
        onOpenChange={(o) => { if (!o) setRestoring(null) }}
        title="Restore this group?"
        sentence={restoring ? `Restore ${restoring.name}? Its people and workflows come back at the next sync.` : ''}
        confirmLabel="Restore group"
        pending={restore.isPending}
        error={restore.error ? errorMessage(restore.error) : null}
        onConfirm={() => restoring && restore.mutate(restoring)}
      />
    </div>
  )
}

function DeleteGroupDialog({ group, onClose }: { group: GroupSummary; onClose: () => void }) {
  const client = useQueryClient()
  const [typed, setTyped] = useState('')
  const impactQ = useQuery({ queryKey: ['delete-impact', group.group_id], queryFn: () => fetchDeleteImpact(group.group_id), gcTime: 0 })
  const impact = impactQ.data
  const remove = useMutation({
    mutationFn: () => deleteGroup(group.group_id, typed, impact!.state_hash),
    onSuccess: async () => {
      toast.success('Group deleted. You can restore it.')
      await client.invalidateQueries()
      onClose()
    },
    onError: (error) => {
      toast.error(errorMessage(error))
      setTyped('')
      void impactQ.refetch()
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-white/10 bg-[#0d0f12]">
        <DialogHeader>
          <DialogTitle>Delete this group?</DialogTitle>
          <DialogDescription>
            Its workflows stop reaching computers at their next update. Nothing is erased and you can restore it.
          </DialogDescription>
        </DialogHeader>
        {impactQ.isError ? (
          <p role="alert" className="text-sm text-red-300">{errorMessage(impactQ.error)}</p>
        ) : !impact ? (
          <p className="text-sm text-zinc-400">Checking what this affects…</p>
        ) : (
          <div className="flex flex-col gap-2 text-sm text-zinc-300">
            <p>
              <strong>{impact.workflows.length}</strong> workflows ({impact.released_count} live, {impact.pending_count} waiting for release, which will be withdrawn)
            </p>
            {impact.workflows.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-zinc-400">
                {impact.workflows.map((w) => <li key={w.skill_slug}>{w.workflow_name}</li>)}
              </ul>
            )}
            <p>
              <strong>{impact.people.length}</strong> people lose access
              {impact.people.length ? `: ${impact.people.map((p) => p.email).join(', ')}` : ''}
            </p>
            <p><strong>{impact.installs_affected}</strong> computers currently have these workflows</p>
            <label className="pt-2" htmlFor="confirm-group">Type <strong>{impact.group.group_name}</strong> to confirm</label>
            <Input id="confirm-group" value={typed} onChange={(event) => setTyped(event.target.value)} className="h-11 md:h-9" />
            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-7" onClick={onClose}>Keep group</Button>
              <Button size="sm" variant="destructive" className="min-h-11 sm:min-h-7" disabled={typed.trim() !== impact.group.group_name || remove.isPending} onClick={() => remove.mutate()}>
                Delete group
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
