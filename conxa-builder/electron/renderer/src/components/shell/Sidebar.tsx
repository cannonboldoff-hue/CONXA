import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { accessMe } from '@/api/accessApi'
import { useAuth } from '@/contexts/AuthContext'
import { ConnectionDot } from '@/components/shell/ConnectionStates'
import { SyncStatus } from '@/components/shell/SyncStatus'
import { SidebarTabs } from '@/components/shell/SidebarTabs'
import { ChatNav } from '@/components/shell/ChatNav'
import { BuilderNav } from '@/components/shell/BuilderNav'
import { FOCUS, REST, ROW } from '@/components/shell/navStyles'
import { useShellStore } from '@/store/shellStore'
import { allowedModes, modeForPath } from '@/lib/shellMode'
import { cn } from '@/lib/utils'

export function Sidebar({ rail }: { rail: boolean }) {
  const { identity } = useAuth()
  const setSettingsOpen = useShellStore((s) => s.setSettingsOpen)
  const storedMode = useShellStore((s) => s.mode)
  const setMode = useShellStore((s) => s.setMode)
  const setLastPath = useShellStore((s) => s.setLastPath)
  const { pathname, search } = useLocation()
  const me = useQuery({ queryKey: ['access-me'], queryFn: accessMe, retry: false, staleTime: 60_000 }).data
  const allowed = allowedModes(me)
  const routeMode = modeForPath(pathname)
  const mode = routeMode ?? storedMode

  // The page decides the tab; remember it, and the last page seen in it.
  useEffect(() => {
    if (!routeMode) return
    setMode(routeMode)
    setLastPath(routeMode, pathname + search)
  }, [routeMode, pathname, search, setMode, setLastPath])

  const emailName = identity?.email?.split('@')[0]
  // The name the company holds for this person (what the dashboard shows) beats the cached sign-in profile (BUG-09).
  const companyName = [me?.first_name, me?.last_name].filter(Boolean).join(' ')
  const displayName = companyName || identity?.name || emailName || 'Dev User'
  const subtitle = me?.workspace_name || identity?.org_name || 'Local workspace'
  const initials =
    displayName.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || 'DU'

  return (
    <aside
      aria-label="Navigation"
      className="flex h-full min-h-0 w-full flex-col bg-[var(--bg-sidebar)]"
    >
      <SidebarTabs allowed={allowed} rail={rail} />
      {mode === 'builder' ? <BuilderNav rail={rail} /> : <ChatNav rail={rail} />}

      <div className={cn('shrink-0 border-t border-[var(--border-subtle)] p-2', rail && 'flex flex-col items-center gap-1')}>
        <button
          type="button"
          title={rail ? `${displayName} · ${subtitle}` : undefined}
          aria-label={`${displayName}, ${subtitle}`}
          onClick={() => setSettingsOpen(true)}
          className={cn(ROW, FOCUS, REST, 'w-full gap-3 px-2.5 py-2', rail && 'justify-center px-0')}
        >
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-default)] bg-white/[0.04] text-xs font-semibold text-brand"
          >
            {initials}
          </span>
          {!rail && (
            <>
              <span className="min-w-0 flex-1 text-left leading-tight">
                <span className="block truncate font-medium text-[#e8e6e3]">{displayName}</span>
                <span className="block truncate text-xs text-[#8e8e8e]">{subtitle}</span>
              </span>
              <ConnectionDot />
            </>
          )}
        </button>
        <SyncStatus compact={rail} />{/* stays mounted in rail mode so background sync never stops */}
      </div>
    </aside>
  )
}
