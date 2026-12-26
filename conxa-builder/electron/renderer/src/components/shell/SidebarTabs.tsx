import { useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Hammer, MessageSquare } from 'lucide-react'
import { HOME, modeForPath, type ShellMode } from '@/lib/shellMode'
import { useShellStore } from '@/store/shellStore'
import { cn } from '@/lib/utils'
import { FOCUS } from '@/components/shell/navStyles'

const TABS: { mode: ShellMode; label: string; icon: typeof Hammer }[] = [
  { mode: 'chat', label: 'Chat', icon: MessageSquare },
  { mode: 'builder', label: 'Builder', icon: Hammer },
]

/** The two sidebar tabs. A person with only one tab sees no control at all. */
export function SidebarTabs({ allowed, rail }: { allowed: ShellMode[]; rail: boolean }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const lastMode = useShellStore((s) => s.mode)
  const lastPath = useShellStore((s) => s.lastPath)
  const refs = useRef<Partial<Record<ShellMode, HTMLButtonElement | null>>>({})
  const current = modeForPath(pathname) ?? lastMode
  const tabs = TABS.filter((t) => allowed.includes(t.mode))
  if (tabs.length < 2) return null

  const go = (m: ShellMode) => navigate(lastPath[m] ?? HOME[m])
  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
    refs.current[next.mode]?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="Mode"
      aria-orientation={rail ? 'vertical' : 'horizontal'}
      className={cn('mx-2 mb-2 gap-0.5 rounded-[10px] bg-white/[0.03] p-0.5', rail ? 'flex flex-col' : 'flex')}
    >
      {tabs.map((t, i) => {
        const selected = t.mode === current
        return (
          <button
            key={t.mode}
            ref={(el) => { refs.current[t.mode] = el }}
            role="tab"
            type="button"
            data-tour={t.mode === 'chat' ? 'tab-chat' : undefined}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            title={rail ? t.label : undefined}
            aria-label={rail ? t.label : undefined}
            onClick={() => go(t.mode)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-[8px] py-1.5 text-sm outline-none transition-colors',
              FOCUS,
              selected ? 'bg-white/[0.07] text-[#e8e6e3]' : 'text-[#a3a3a3] hover:bg-white/[0.04]',
            )}
          >
            <t.icon className="size-4 shrink-0" />
            {!rail && t.label}
          </button>
        )
      })}
    </div>
  )
}
