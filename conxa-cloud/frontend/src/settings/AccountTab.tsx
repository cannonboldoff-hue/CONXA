'use client'

import { useClerk, useOrganizationList } from '@clerk/nextjs'
import { LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { initials } from '@/lib/initials'
import { displayName, useMe } from '@/settings/useMe'

function SwitchCompany() {
  const { userMemberships, setActive, isLoaded } = useOrganizationList({ userMemberships: { infinite: true } })
  const rows = userMemberships?.data ?? []
  if (!isLoaded || rows.length < 2) return null
  return (
    <div>
      <h3 className="text-sm font-semibold text-zinc-100">Switch company</h3>
      <ul className="mt-2 space-y-1">
        {rows.map((m) => (
          <li key={m.id}>
            <Button
              variant="ghost"
              className="min-h-11 w-full justify-start sm:min-h-8"
              onClick={async () => {
                await setActive?.({ organization: m.organization.id })
                window.location.assign('/dashboard')
              }}
            >
              {m.organization.name}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function AccountTab() {
  const { signOut } = useClerk()
  const { me } = useMe()
  const name = displayName(me)
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.04] text-sm font-semibold text-cyan-300">
          {initials(name)}
        </span>
        <div className="min-w-0">
          <p className="truncate text-base font-medium text-zinc-100">{name}</p>
          <p className="truncate text-sm text-zinc-400">{me?.user.email ?? ''}</p>
          <p className="truncate text-sm text-zinc-400">{me?.workspace.name ?? 'Your company'} · Admin</p>
        </div>
      </div>
      <p className="text-xs text-zinc-500">Signed in as {me?.user.email ?? '—'}</p>
      {me && (me.memberships ?? 0) > 1 ? <SwitchCompany /> : null}
      <Button variant="outline" className="min-h-11 sm:min-h-8" onClick={() => signOut({ redirectUrl: '/sign-in' })}>
        <LogOut aria-hidden /> Sign out
      </Button>
    </div>
  )
}
