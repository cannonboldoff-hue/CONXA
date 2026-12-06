import { NavLink, useLocation } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export const ROW = 'flex items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-sm outline-none transition-colors'
export const REST = 'text-[#a3a3a3] hover:bg-white/[0.04] hover:text-[#e8e6e3]'
export const SELECTED = 'bg-white/[0.07] text-[#e8e6e3]'
export const FOCUS = 'focus-visible:ring-2 focus-visible:ring-brand/55 focus-visible:ring-offset-0'

export function Kbd({ children }: { children: string }) {
  return <span className="ml-auto text-[0.6875rem] font-medium text-[#8e8e8e]">{children}</span>
}

export function NavItem({ to, icon: Icon, label, rail, trailing, tour, exact }: {
  tour?: string
  to: string
  icon: LucideIcon
  label: string
  rail: boolean
  trailing?: React.ReactNode
  /** Active only on exactly this path (New chat must not light up on a chat thread). */
  exact?: boolean
}) {
  const { pathname } = useLocation()
  const active = pathname === to || (!exact && pathname.startsWith(`${to}/`))
  return (
    <NavLink
      to={to}
      data-tour={tour}
      title={rail ? label : undefined}
      className={cn(ROW, FOCUS, active ? SELECTED : REST, rail && 'justify-center px-0')}
    >
      <Icon className="size-4 shrink-0" />
      {!rail && <span className="truncate">{label}</span>}
      {!rail && trailing}
    </NavLink>
  )
}
