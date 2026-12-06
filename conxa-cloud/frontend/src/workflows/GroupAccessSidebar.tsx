'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal } from 'lucide-react'
import { fetchGroupMembers, fetchPeopleV2, setGroupMember, type GroupMember } from '@/api/adminApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ago } from '@/lib/ago'
import { errorMessage } from '@/lib/apiBase'
import { initials } from '@/lib/initials'

const first = (name: string) => name.split(' ')[0] || name

export function GroupAccessSidebar({ groupId, groupName }: { groupId: string; groupName: string }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['group-access', groupId], queryFn: () => fetchGroupMembers(groupId), retry: false })
  const [action, setAction] = useState<{ m: GroupMember; to: 'run' | 'build' | 'none' } | null>(null)
  const [giving, setGiving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const change = useMutation({
    mutationFn: ({ email, role, text }: { email: string; role: 'run' | 'build' | 'none'; text: string }) => setGroupMember(groupId, email, role, text),
    onSuccess: () => {
      setAction(null)
      setGiving(false)
      for (const k of [['group-access', groupId], ['people'], ['groups-summary']]) qc.invalidateQueries({ queryKey: k })
    },
    onError: (e) => setError(errorMessage(e)),
  })

  const members = q.data?.members ?? []
  const sentence = action
    ? action.to === 'build'
      ? `Let ${first(action.m.name)} build workflows in ${groupName}? The Builder tab appears for them in Conxa.`
      : action.to === 'run'
        ? `Stop ${first(action.m.name)} building in ${groupName}? They can still run its workflows.`
        : `${first(action.m.name)} will lose every ${groupName} workflow from their computer the next time it syncs. Their access to other groups does not change. This is recorded in the audit log.`
    : ''

  return (
    <section aria-labelledby="access-h" className="space-y-4">
      <div>
        <h2 id="access-h" className="text-sm font-semibold text-zinc-100">Who can use {groupName}</h2>
        {q.isSuccess && <p className="text-xs text-zinc-400">{members.length} {members.length === 1 ? 'person' : 'people'}</p>}
      </div>

      {q.isPending ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : q.isError ? (
        <ErrorBlock title="We could not load who can use this group." error={q.error} onRetry={() => q.refetch()} />
      ) : members.length === 0 ? (
        <p className="text-sm text-zinc-300">Nobody can use {groupName} yet.</p>
      ) : (
        <ul>
          {members.map((m) => (
            <li key={m.email} className="flex items-start gap-3 border-b border-white/8 py-3">
              <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.04] text-[10px] font-semibold text-cyan-300">{initials(m.name)}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-zinc-100">{m.name}</p>
                <p className="text-xs text-zinc-300">{m.role === 'build' ? 'Runs, builds' : 'Runs'}</p>
                <p className="text-[11px] text-zinc-500">{m.last_run_at ? `Last ran here ${ago(m.last_run_at)}` : 'Has not run anything here yet'}</p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Actions for ${m.name}`}><MoreHorizontal aria-hidden /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {m.role === 'run' ? (
                    <DropdownMenuItem onSelect={() => { setError(null); setAction({ m, to: 'build' }) }}>Let them build here</DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => { setError(null); setAction({ m, to: 'run' }) }}>Stop them building here</DropdownMenuItem>
                  )}
                  <DropdownMenuItem destructive onSelect={() => { setError(null); setAction({ m, to: 'none' }) }}>Remove from this group…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <Button variant="outline" className="min-h-11 w-full sm:min-h-8" onClick={() => { setError(null); setGiving(true) }}>+ Give access</Button>

      <ConfirmSheet
        open={!!action}
        onOpenChange={(o) => { if (!o) setAction(null) }}
        title={action?.to === 'none' ? `Remove ${action.m.name}?` : action?.to === 'build' ? 'Let them build here?' : 'Stop them building here?'}
        sentence={sentence}
        confirmLabel={action?.to === 'none' ? 'Remove' : action?.to === 'build' ? 'Let them build' : 'Stop building'}
        destructive={action?.to === 'none'}
        pending={change.isPending}
        error={error}
        onConfirm={() => action && change.mutate({ email: action.m.email, role: action.to, text: sentence })}
      />
      {giving && <GiveAccess groupId={groupId} groupName={groupName} existing={members.map((m) => m.email)} onClose={() => setGiving(false)} pending={change.isPending} error={error} onGive={(email, role, text) => change.mutate({ email, role, text })} />}
    </section>
  )
}

function GiveAccess({
  groupName, existing, onClose, onGive, pending, error,
}: {
  groupId: string; groupName: string; existing: string[]; onClose: () => void
  onGive: (email: string, role: 'run' | 'build', text: string) => void; pending: boolean; error: string | null
}) {
  const people = useQuery({ queryKey: ['people'], queryFn: () => fetchPeopleV2(), retry: false })
  const [search, setSearch] = useState('')
  const [email, setEmail] = useState<string | null>(null)
  const [role, setRole] = useState<'run' | 'build'>('run')
  const pool = (people.data?.people ?? []).filter((p) => !p.is_admin && !existing.includes(p.email))
  const needle = search.trim().toLowerCase()
  const list = pool.filter((p) => `${p.first_name} ${p.last_name} ${p.email}`.toLowerCase().includes(needle))
  const chosen = pool.find((p) => p.email === email)
  const fname = chosen?.first_name || chosen?.email || ''
  const sentence = chosen ? `${fname} will be able to run${role === 'build' ? ' and build' : ''} workflows in ${groupName}.` : ''

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-w-md border-white/10 bg-[#0d0f12]">
        <DialogTitle className="text-base font-semibold text-zinc-50">Give access to {groupName}</DialogTitle>
        <DialogDescription className="sr-only">Pick a person and what they can do in this group.</DialogDescription>
        <Input aria-label="Search people" placeholder="Search people" value={search} onChange={(e) => setSearch(e.target.value)} className="h-11 md:h-9" />
        <div role="radiogroup" aria-label="Person" className="max-h-48 overflow-y-auto">
          {people.isPending ? <Skeleton className="h-11" /> : people.isError ? (
            <ErrorBlock title="We could not load your people." error={people.error} onRetry={() => people.refetch()} />
          ) : list.length === 0 ? (
            <p className="py-2 text-sm text-zinc-400">No one else to add.</p>
          ) : list.map((p) => (
            <button key={p.email} type="button" role="radio" aria-checked={email === p.email} onClick={() => setEmail(p.email)}
              className={`flex min-h-11 w-full flex-col justify-center rounded-md px-2 text-left text-sm outline-none focus-visible:outline-2 focus-visible:outline-cyan-400/70 ${email === p.email ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'}`}>
              <span className="text-zinc-100">{`${p.first_name} ${p.last_name}`.trim() || p.email}{p.status === 'invited' ? ' (waiting to join)' : ''}</span>
              <span className="text-xs text-zinc-400">{p.email}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-zinc-400">Someone new? <Link href="/approvals" className="underline underline-offset-2">Add them in Approvals.</Link></p>
        {chosen && (
          <div role="radiogroup" aria-label="What they can do" className="space-y-2">
            {([['run', 'Runs', 'Gets this group’s workflows and the Chat tab.'], ['build', 'Runs and builds', 'Also records and edits workflows here, with the Builder tab.']] as const).map(([v, l, h]) => (
              <button key={v} type="button" role="radio" aria-checked={role === v} onClick={() => setRole(v)}
                className={`block min-h-11 w-full rounded-md border px-3 py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-cyan-400/70 ${role === v ? 'border-white/25 bg-white/[0.06]' : 'border-white/8'}`}>
                <span className="block text-sm text-zinc-100">{l}</span>
                <span className="block text-xs text-zinc-400">{h}</span>
              </button>
            ))}
            <p className="text-sm text-zinc-300" aria-live="polite">{sentence}</p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" className="min-h-11 sm:min-h-8" onClick={onClose}>Cancel</Button>
          <Button disabled={!chosen || pending} className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" onClick={() => chosen && onGive(chosen.email, role, sentence)}>
            {pending ? 'Giving access…' : 'Give access'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
