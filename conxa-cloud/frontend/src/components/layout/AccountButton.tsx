'use client'

import { cn } from '@/lib/utils'
import { initials } from '@/lib/initials'
import { displayName, useMe } from '@/settings/useMe'
import { useSettings } from '@/settings/useSettings'

/** Sidebar footer: who you are and which company. Opens Settings. */
export function AccountButton({ collapsed = false, onOpen }: { collapsed?: boolean; onOpen?: () => void }) {
  const { open } = useSettings()
  const { me } = useMe()
  const name = displayName(me)
  const company = me?.workspace.name ?? 'Your company'
  return (
    <button
      type="button"
      aria-label={`${name}, ${company}. Open settings`}
      title={collapsed ? `${name}\n${company}` : undefined}
      onClick={() => { onOpen?.(); open('account') }}
      className={cn(
        'flex min-h-11 w-full items-center gap-3 border-t border-white/8 px-4 py-3 text-left outline-none transition-colors hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-400/70',
        collapsed && 'justify-center px-2',
      )}
    >
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.04] text-xs font-semibold text-cyan-300">
        {initials(name)}
      </span>
      {!collapsed && (
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-zinc-100">{name}</span>
          <span className="block truncate text-xs text-zinc-400">{company}</span>
          <span className="block truncate text-[10px] text-zinc-500">Dashboard release {process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev'}</span>
        </span>
      )}
    </button>
  )
}
