'use client'

import { useState } from 'react'
import { OrganizationProfile } from '@clerk/nextjs'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  fetchDevices,
  fetchPeople,
  invitePerson,
  reassignPerson,
  reinvitePerson,
  removeDevice,
  revokePerson,
  updatePerson,
  type Person,
  type Roles,
  type SeatUse,
} from '@/api/accessApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/product/ProductPrimitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/apiBase'
import { clerkAppearance } from '@/lib/clerkAppearance'

const ROLE_LABELS: { key: keyof Roles; label: string; help: string }[] = [
  { key: 'builder', label: 'Builds workflows', help: 'Uses Build Studio. Takes a Builder seat.' },
  { key: 'execute', label: 'Uses Conxa Execute', help: 'Takes an Execute licence (free for Builders).' },
  { key: 'agent', label: 'Uses an AI agent', help: 'Claude and other agents. No licence, no limit.' },
]

function Seat({ label, seat }: { label: string; seat: SeatUse }) {
  return (
    <div className="rounded-lg border border-white/8 bg-white/[0.03] px-4 py-3">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="text-lg font-semibold text-white">
        {seat.used}
        {seat.limit === null ? '' : ` of ${seat.limit}`}
      </p>
    </div>
  )
}

const DEFAULT_ROLES: Roles = { builder: false, execute: false, agent: true }

export function PeoplePage() {
  const client = useQueryClient()
  const peopleQ = useQuery({ queryKey: ['people'], queryFn: fetchPeople })
  const [email, setEmail] = useState('')
  const [roles, setRoles] = useState<Roles>(DEFAULT_ROLES)
  const [openRow, setOpenRow] = useState('')

  const refresh = () => client.invalidateQueries({ queryKey: ['people'] })
  const act = useMutation({
    mutationFn: (work: () => Promise<unknown>) => work(),
    onSuccess: refresh,
    onError: (error) => toast.error(errorMessage(error)),
  })
  const invite = useMutation({
    mutationFn: () => invitePerson({ email, roles }),
    onSuccess: (person) => {
      toast.success(
        person.invite_sent ? `Invitation sent to ${person.email}` : `${person.email} added. They already have a sign-in.`,
      )
      setEmail('')
      setRoles(DEFAULT_ROLES)
      void refresh()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        title="People"
        description="Who can build, run and approve."
        info="Invite people by email. Which groups each person may see or run is set on the group."
      />
      <main className="flex w-full max-w-5xl flex-col gap-4 px-4 py-4 sm:px-6">
        {peopleQ.data && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Seat label="Builder seats" seat={peopleQ.data.seats.builder} />
            <Seat label="Execute licences" seat={peopleQ.data.seats.execute} />
            <div className="rounded-lg border border-white/8 bg-white/[0.03] px-4 py-3">
              <p className="text-xs text-zinc-500">AI agent users</p>
              <p className="text-lg font-semibold text-white">Unlimited</p>
            </div>
          </div>
        )}

        <form
          className="flex flex-col gap-3 rounded-lg border border-white/8 bg-white/[0.03] p-4"
          onSubmit={(event) => {
            event.preventDefault()
            invite.mutate()
          }}
        >
          <label className="text-sm font-medium text-white" htmlFor="invite-email">
            Invite someone
          </label>
          <Input
            id="invite-email"
            type="email"
            required
            placeholder="name@company.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <fieldset className="flex flex-wrap gap-4">
            <legend className="sr-only">What they will do</legend>
            {ROLE_LABELS.map((role) => (
              <label key={role.key} className="flex items-start gap-2 text-sm text-zinc-300" title={role.help}>
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={roles[role.key]}
                  onChange={(event) => setRoles({ ...roles, [role.key]: event.target.checked })}
                />
                {role.label}
              </label>
            ))}
          </fieldset>
          <div>
            <Button type="submit" size="sm" disabled={invite.isPending || !Object.values(roles).some(Boolean)}>
              {invite.isPending ? 'Sending…' : 'Send invitation'}
            </Button>
          </div>
          <p className="text-xs text-zinc-500">
            They get an email to set their own password. Conxa never sees or sends passwords.
          </p>
        </form>

        {peopleQ.isLoading ? (
          <LoadingState />
        ) : peopleQ.isError ? (
          <ErrorState message={errorMessage(peopleQ.error)} />
        ) : !peopleQ.data?.people.length ? (
          <EmptyState title="No one yet" description="Invite the first person above." />
        ) : (
          <ul className="divide-y divide-white/8 rounded-lg border border-white/8">
            {peopleQ.data.people.map((person) => (
              <PersonRow
                key={person.email}
                person={person}
                open={openRow === person.email}
                onToggle={() => setOpenRow(openRow === person.email ? '' : person.email)}
                run={(work) => act.mutate(work)}
              />
            ))}
          </ul>
        )}

        <details className="rounded-lg border border-white/8 p-4">
          <summary className="cursor-pointer text-sm text-zinc-400">Advanced: organization members and admins</summary>
          <div className="pt-4">
            <OrganizationProfile appearance={clerkAppearance} routing="hash" />
          </div>
        </details>
      </main>
    </div>
  )
}

function PersonRow({
  person,
  open,
  onToggle,
  run,
}: {
  person: Person
  open: boolean
  onToggle: () => void
  run: (work: () => Promise<unknown>) => void
}) {
  const [limit, setLimit] = useState(person.ai_monthly_limit === null ? '' : String(person.ai_monthly_limit / 1_000_000))
  const [moveTo, setMoveTo] = useState('')
  const devicesQ = useQuery({
    queryKey: ['devices', person.email],
    queryFn: () => fetchDevices(person.email),
    enabled: open && person.devices > 0,
  })
  const revoked = person.status === 'revoked'
  const held = ROLE_LABELS.filter((r) => person.roles[r.key]).map((r) => r.label)

  return (
    <li className="px-4 py-3">
      <button type="button" className="flex w-full items-center gap-3 text-left" onClick={onToggle} aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-white">{person.name || person.email}</span>
          <span className="block truncate text-xs text-zinc-500">{held.join(' · ') || 'No role'}</span>
        </span>
        <Badge variant="outline">
          {revoked ? 'Removed' : person.status === 'invited' ? 'Invited' : person.org_admin ? 'Admin' : 'Active'}
        </Badge>
      </button>

      {open && (
        <div className="mt-3 flex flex-col gap-3 text-sm text-zinc-300">
          <p className="text-xs text-zinc-500">{person.email}</p>
          {!revoked && (
            <>
              <div className="flex flex-wrap gap-4">
                {ROLE_LABELS.map((role) => (
                  <label key={role.key} className="flex items-center gap-2" title={role.help}>
                    <input
                      type="checkbox"
                      checked={person.roles[role.key]}
                      onChange={(event) =>
                        run(() =>
                          updatePerson(person.email, { roles: { ...person.roles, [role.key]: event.target.checked } }),
                        )
                      }
                    />
                    {role.label}
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor={`limit-${person.email}`}>Monthly AI limit (million tokens)</label>
                <Input
                  id={`limit-${person.email}`}
                  type="number"
                  min="0"
                  step="0.1"
                  className="w-32"
                  placeholder="No limit"
                  value={limit}
                  onChange={(event) => setLimit(event.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    run(() =>
                      updatePerson(person.email, {
                        ai_monthly_limit: limit === '' ? null : Math.round(Number(limit) * 1_000_000),
                      }),
                    )
                  }
                >
                  Save
                </Button>
              </div>
              {devicesQ.data?.devices.map((device) => (
                <div key={device.token_id} className="flex items-center gap-2">
                  <span>Computer: {device.device_name || 'unnamed'}</span>
                  <Button size="sm" variant="outline" onClick={() => run(() => removeDevice(person.email, device.token_id))}>
                    Remove
                  </Button>
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="email"
                  className="w-64"
                  placeholder="Give this seat to…"
                  aria-label="Email of the new person"
                  value={moveTo}
                  onChange={(event) => setMoveTo(event.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!moveTo.includes('@')}
                  onClick={() => run(() => reassignPerson(person.email, moveTo))}
                >
                  Reassign
                </Button>
              </div>
            </>
          )}
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => run(() => reinvitePerson(person.email))}>
              {revoked ? 'Restore access' : 'Send invitation again'}
            </Button>
            {!revoked && !person.org_admin && (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => {
                  if (window.confirm(`Remove ${person.email}'s access? They are signed out at once.`)) {
                    run(() => revokePerson(person.email))
                  }
                }}
              >
                Remove access
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}
