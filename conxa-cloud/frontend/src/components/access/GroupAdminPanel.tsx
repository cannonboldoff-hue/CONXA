'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  PERMS,
  deleteGroup,
  fetchDeleteImpact,
  fetchGroupAccess,
  fetchPeople,
  restoreGroup,
  saveGroupAccess,
  type Perm,
} from '@/api/accessApi'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/apiBase'

/** Who may do what in one group, and the guarded way to delete it. Admin only: the server refuses others. */
export function GroupAdminPanel({ groupId, status }: { groupId: string; status?: string }) {
  const client = useQueryClient()
  const peopleQ = useQuery({ queryKey: ['people'], queryFn: fetchPeople, retry: false })
  const accessQ = useQuery({ queryKey: ['group-access', groupId], queryFn: () => fetchGroupAccess(groupId), retry: false })
  const [deleting, setDeleting] = useState(false)

  const save = useMutation({
    mutationFn: (members: Record<string, Perm[]>) => saveGroupAccess(groupId, members),
    onSuccess: () => client.invalidateQueries({ queryKey: ['group-access', groupId] }),
    onError: (error) => toast.error(errorMessage(error)),
  })
  const restore = useMutation({
    mutationFn: () => restoreGroup(groupId),
    onSuccess: () => client.invalidateQueries(),
    onError: (error) => toast.error(errorMessage(error)),
  })

  if (peopleQ.isError || accessQ.isError) return null
  const members = accessQ.data?.members ?? {}
  const people = (peopleQ.data?.people ?? []).filter((p) => p.status !== 'revoked')

  const nobodyRuns = !people.some((p) => p.org_admin || (members[p.email] ?? []).includes('run'))

  function toggle(email: string, perm: Perm, on: boolean) {
    const held = new Set(members[email] ?? [])
    if (on) held.add(perm)
    else held.delete(perm)
    // Creating, editing and sending all need seeing.
    if (!on && perm === 'view') (['create', 'edit', 'submit'] as Perm[]).forEach((p) => held.delete(p))
    save.mutate({ ...members, [email]: [...held] })
  }

  if (status === 'deleted') {
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-100">
        <p className="mb-2">This group was deleted. Its workflows no longer reach any computer. Nothing was erased.</p>
        <Button size="sm" onClick={() => restore.mutate()} disabled={restore.isPending}>
          Restore group
        </Button>
      </div>
    )
  }

  return (
    <section className="rounded-lg border border-white/8 bg-white/[0.03] p-4">
      <h2 className="text-sm font-semibold text-white">Who has access</h2>
      {people.length > 0 && nobodyRuns ? (
        <p className="pt-2 text-sm text-amber-300">Nobody can run this group&apos;s workflows yet. Tick Run for someone.</p>
      ) : null}
      {people.length === 0 ? (
        <p className="pt-2 text-sm text-zinc-500">Invite people on the People page first.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-zinc-300">
            <thead className="text-xs text-zinc-500">
              <tr>
                <th className="py-2">Person</th>
                {PERMS.map((p) => (
                  <th key={p.key} className="px-2">
                    {p.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {people.map((person) => (
                <tr key={person.email} className="border-t border-white/8">
                  <td className="py-2">{person.email}</td>
                  {PERMS.map((p) => {
                    const needsBuilder = ['create', 'edit', 'submit'].includes(p.key) && !person.roles.builder
                    return (
                      <td key={p.key} className="px-2">
                        <input
                          type="checkbox"
                          aria-label={`${p.label}: ${person.email}`}
                          title={person.org_admin ? 'Admins can do everything' : needsBuilder ? 'Needs a Builder seat' : undefined}
                          disabled={person.org_admin || needsBuilder || save.isPending}
                          checked={person.org_admin || (members[person.email] ?? []).includes(p.key)}
                          onChange={(event) => toggle(person.email, p.key, event.target.checked)}
                        />
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {groupId !== '_default' && (
        <div className="pt-4">
          <Button size="sm" variant="destructive" onClick={() => setDeleting(true)}>
            Delete group…
          </Button>
        </div>
      )}
      {deleting && <DeleteGroupDialog groupId={groupId} onClose={() => setDeleting(false)} />}
    </section>
  )
}

function DeleteGroupDialog({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const router = useRouter()
  const client = useQueryClient()
  const [typed, setTyped] = useState('')
  const impactQ = useQuery({ queryKey: ['delete-impact', groupId], queryFn: () => fetchDeleteImpact(groupId), gcTime: 0 })
  const impact = impactQ.data
  const remove = useMutation({
    mutationFn: () => deleteGroup(groupId, typed, impact!.state_hash),
    onSuccess: async () => {
      toast.success('Group deleted. You can restore it.')
      await client.invalidateQueries()
      router.push('/packages')
    },
    onError: (error) => {
      toast.error(errorMessage(error))
      setTyped('')
      void impactQ.refetch()
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this group?</DialogTitle>
          <DialogDescription>
            Its workflows stop reaching computers at their next update. Nothing is erased and you can restore it.
          </DialogDescription>
        </DialogHeader>
        {impactQ.isError ? (
          <p className="text-sm text-red-300">{errorMessage(impactQ.error)}</p>
        ) : !impact ? (
          <p className="text-sm text-zinc-500">Checking what this affects…</p>
        ) : (
          <div className="flex flex-col gap-2 text-sm text-zinc-300">
            <p>
              <strong>{impact.workflows.length}</strong> workflows ({impact.released_count} live,{' '}
              {impact.pending_count} waiting for approval, which will be withdrawn)
            </p>
            {impact.workflows.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-zinc-400">
                {impact.workflows.map((w) => (
                  <li key={w.skill_slug}>{w.workflow_name}</li>
                ))}
              </ul>
            )}
            <p>
              <strong>{impact.people.length}</strong> people lose access
              {impact.people.length ? `: ${impact.people.map((p) => p.email).join(', ')}` : ''}
            </p>
            <p>
              <strong>{impact.installs_affected}</strong> computers currently have these workflows
            </p>
            <label className="pt-2" htmlFor="confirm-group">
              Type <strong>{impact.group.group_name}</strong> to confirm
            </label>
            <Input id="confirm-group" value={typed} onChange={(event) => setTyped(event.target.value)} />
            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="ghost" onClick={onClose}>
                Keep group
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={typed.trim() !== impact.group.group_name || remove.isPending}
                onClick={() => remove.mutate()}
              >
                Delete group
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
