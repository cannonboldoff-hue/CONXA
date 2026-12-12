'use client'

import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { fetchPeopleV2, makeAdmin, removePerson, resendInvitation, type PersonV2 } from '@/api/adminApi'
import { fetchGroups } from '@/api/workflowsApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ago } from '@/lib/ago'
import { errorMessage } from '@/lib/apiBase'
import { initials } from '@/lib/initials'
import { queryKeys } from '@/lib/queryKeys'
import { cn } from '@/lib/utils'
import { EditAccessDialog } from '@/approvals/EditAccessDialog'
import { useMe } from '@/settings/useMe'

const fullName = (p: PersonV2) => `${p.first_name} ${p.last_name}`.trim() || p.email

export function PeopleList() {
  const qc = useQueryClient()
  const { me } = useMe()
  const q = useQuery({ queryKey: ['people'], queryFn: () => fetchPeopleV2(), retry: false })
  const groupsQ = useQuery({ queryKey: queryKeys.groups, queryFn: fetchGroups })
  const [search, setSearch] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [edit, setEdit] = useState<PersonV2 | null>(null)
  const [remove, setRemove] = useState<{ p: PersonV2; invited: boolean } | null>(null)
  const [promote, setPromote] = useState<PersonV2 | null>(null)
  const [error, setError] = useState<string | null>(null)

  const groups = useMemo(
    () => (groupsQ.data?.groups ?? []).filter((g) => g.status !== 'deleted' && g.status !== 'rejected' && g.status !== 'pending').map((g) => ({ group_id: g.group_id, name: g.group_name })),
    [groupsQ.data],
  )
  const names = useMemo(() => Object.fromEntries((groupsQ.data?.groups ?? []).map((g) => [g.group_id, g.group_name])), [groupsQ.data])

  const all = useMemo(() => {
    const list = q.data?.people ?? []
    return [...list].sort((a, b) => Number(b.is_admin) - Number(a.is_admin))
  }, [q.data])
  const invitedCount = all.filter((p) => p.status === 'invited').length
  const needle = search.trim().toLowerCase()
  const rows = all.filter(
    (p) => (!waiting || p.status === 'invited') && (!needle || fullName(p).toLowerCase().includes(needle) || p.email.toLowerCase().includes(needle)),
  )

  const resend = useMutation({
    mutationFn: (p: PersonV2) => resendInvitation(p.email),
    onSuccess: (_d, p) => toast.success(`Invitation sent again to ${p.email}.`),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const doRemove = useMutation({
    mutationFn: ({ p, text }: { p: PersonV2; text: string }) => removePerson(p.email, text),
    onSuccess: () => { setRemove(null); qc.invalidateQueries({ queryKey: ['people'] }); qc.invalidateQueries({ queryKey: ['computers'] }) },
    onError: (e) => setError(errorMessage(e)),
  })

  const doPromote = useMutation({
    mutationFn: ({ p, text }: { p: PersonV2; text: string }) => makeAdmin(p.email, text),
    onSuccess: () => { setPromote(null); qc.invalidateQueries({ queryKey: ['people'] }) },
    onError: (e) => setError(errorMessage(e)),
  })

  const company = me?.workspace.name ?? 'your company'
  const myEmail = me?.user.email?.toLowerCase()
  const promoteText = promote
    ? `Make ${fullName(promote)} an admin of ${company}? They will be able to do everything you can: release workflows, add and remove people, choose the AI and manage billing. This is recorded in the audit log.`
    : ''
  const removeText = remove
    ? remove.invited
      ? `Cancel ${remove.p.first_name || remove.p.email}’s invitation? The link in their email stops working.`
      : `Remove ${fullName(remove.p)} from ${company}? Every workflow leaves their computer at its next sync, and they can no longer sign in. This is recorded in the audit log.`
    : ''

  return (
    <section aria-labelledby="people-h" className="space-y-4">
      <div className="space-y-3 lg:sticky lg:top-0 lg:z-10 lg:bg-[#0a0c0f] lg:pb-3">
        <h2 id="people-h" className="text-sm font-semibold text-zinc-100">
          People with access <span className="ml-1 text-[11px] font-normal tabular-nums text-zinc-400">{q.isPending ? '' : all.length}</span>
        </h2>
        <Input aria-label="Search by name or email" placeholder="Search by name or email" value={search} onChange={(e) => setSearch(e.target.value)} className="h-11 md:h-9" />
        <div role="radiogroup" aria-label="Show" className="inline-flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
          {[
            { v: false, l: 'Everyone' },
            { v: true, l: `Waiting to join (${invitedCount})` },
          ].map((o) => (
            <button
              key={o.l}
              type="button"
              role="radio"
              aria-checked={waiting === o.v}
              onClick={() => setWaiting(o.v)}
              className={cn('min-h-11 rounded-md px-3 text-xs outline-none focus-visible:outline-2 focus-visible:outline-cyan-400/70 md:min-h-7', waiting === o.v ? 'bg-white/[0.09] text-zinc-100' : 'text-zinc-400 hover:text-zinc-100')}
            >
              {o.l}
            </button>
          ))}
        </div>
      </div>

      {q.isPending ? (
        <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : q.isError ? (
        <ErrorBlock title="We could not load your people." error={q.error} onRetry={() => q.refetch()} />
      ) : all.length <= 1 && !needle && !waiting && all.every((p) => p.is_admin) ? (
        <p className="text-sm text-zinc-300">Only you so far. Add your first person with the form.</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-zinc-300">{needle ? `No one matches “${search.trim()}”.` : 'No one is waiting to join.'}</p>
      ) : (
        <ul>
          {rows.map((p) => (
            <li key={p.email} className="flex items-start gap-3 border-b border-white/8 py-3">
              <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.04] text-[11px] font-semibold text-cyan-300">
                {initials(fullName(p))}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-100">
                  {fullName(p)}
                  {p.is_admin && <span className="rounded bg-white/[0.06] px-1.5 text-[11px] text-zinc-300">{p.email.toLowerCase() === myEmail ? 'You · Admin' : 'Admin'}</span>}
                  {p.status === 'invited' && <span className="rounded bg-white/[0.06] px-1.5 text-[11px] text-zinc-300">Waiting to join</span>}
                </p>
                <p className="truncate text-xs text-zinc-400">{p.email}</p>
                {!p.is_admin && (
                  <>
                    <p className="text-xs text-zinc-300">Runs: {p.run_groups.map((id) => names[id] ?? id).join(', ') || 'None'}</p>
                    <p className="text-xs text-zinc-300">Builds: {p.build_groups.map((id) => names[id] ?? id).join(', ') || 'None'}</p>
                  </>
                )}
                <p className="text-[11px] text-zinc-500">
                  {p.status === 'invited' ? `Invited ${p.invited_at ? ago(p.invited_at) : ''}` : p.last_seen ? `Last seen ${ago(p.last_seen)}` : ''}
                </p>
              </div>
              {p.email.toLowerCase() !== myEmail && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Actions for ${fullName(p)}`}><MoreHorizontal aria-hidden /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {p.status === 'active' ? (
                      <>
                        {p.is_admin ? (
                          <DropdownMenuItem onSelect={() => setEdit(p)}>Remove admin rights…</DropdownMenuItem>
                        ) : (
                          <>
                            <DropdownMenuItem onSelect={() => setEdit(p)}>Change access…</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => { setError(null); setPromote(p) }}>Make admin…</DropdownMenuItem>
                          </>
                        )}
                        <DropdownMenuItem destructive onSelect={() => { setError(null); setRemove({ p, invited: false }) }}>Remove from company…</DropdownMenuItem>
                      </>
                    ) : (
                      <>
                        <DropdownMenuItem onSelect={() => resend.mutate(p)}>Resend invitation</DropdownMenuItem>
                        <DropdownMenuItem destructive onSelect={() => { setError(null); setRemove({ p, invited: true }) }}>Cancel invitation…</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          ))}
        </ul>
      )}

      <EditAccessDialog person={edit} groups={groups} onClose={() => setEdit(null)} />
      <ConfirmSheet
        open={!!promote}
        onOpenChange={(o) => { if (!o) setPromote(null) }}
        title="Make this person an admin?"
        sentence={promoteText}
        confirmLabel="Make admin"
        pending={doPromote.isPending}
        error={error}
        onConfirm={() => promote && doPromote.mutate({ p: promote, text: promoteText })}
      />
      <ConfirmSheet
        open={!!remove}
        onOpenChange={(o) => { if (!o) setRemove(null) }}
        title={remove?.invited ? 'Cancel this invitation?' : 'Remove from company?'}
        sentence={removeText}
        confirmLabel={remove?.invited ? 'Cancel invitation' : 'Remove'}
        destructive
        pending={doRemove.isPending}
        error={error}
        onConfirm={() => remove && doRemove.mutate({ p: remove.p, text: removeText })}
      />
    </section>
  )
}
