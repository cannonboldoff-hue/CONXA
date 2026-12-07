'use client'

import { WorkspaceAccessSettings } from '@/components/access/WorkspaceAccessSettings'
import { SUPPORT_EMAIL } from '@/lib/contact'
import { displayName, useMe } from '@/settings/useMe'

const POSITIONS: Record<string, string> = {
  owner: 'Founder or Co-Founder',
  director: 'Director',
  finance_head: 'Finance or accounts head',
  manager: 'Manager',
  it_ops: 'IT or operations',
}

function Row({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 border-b border-white/8 py-2 last:border-b-0">
      <dt className="text-sm text-zinc-400">{label}</dt>
      <dd className="min-w-0 truncate text-sm text-zinc-100">{value || '—'}</dd>
    </div>
  )
}

export function CompanyTab() {
  const { me } = useMe()
  const pos = me?.profile?.position ?? ''
  return (
    <div className="space-y-6">
      <dl>
        <Row label="Company name" value={me?.workspace.name} />
        <Row label="Admin" value={displayName(me)} />
        <Row label="Email" value={me?.user.email} />
        <Row label="Phone" value={me?.profile?.phone} />
        <Row label="Position" value={POSITIONS[pos] ?? pos} />
      </dl>
      <p className="text-sm text-zinc-400">To change these, write to <a className="text-zinc-200 underline underline-offset-2" href={`mailto:${SUPPORT_EMAIL}`}>support</a>.</p>
      <details className="text-sm text-zinc-300">
        <summary className="min-h-11 cursor-pointer py-2 sm:min-h-0">Details</summary>
        <dl className="mt-2">
          <Row label="Workspace slug" value={me?.workspace.slug} />
          <Row label="Workspace ID" value={me?.workspace.id} />
        </dl>
      </details>
      <details className="text-sm text-zinc-300">
        <summary className="min-h-11 cursor-pointer py-2 sm:min-h-0">Where workflows are kept (advanced)</summary>
        <div className="mt-3"><WorkspaceAccessSettings /></div>
      </details>
    </div>
  )
}
