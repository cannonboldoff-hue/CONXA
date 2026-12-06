'use client'

import { type ReactNode, Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import {
  Bug,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  Home,
  Menu,
  PackageCheck,
  Server,
  TrendingUp,
  UserPlus,
} from 'lucide-react'
import { fetchAttention } from '@/api/adminApi'
import { fetchMe } from '@/api/productApi'
import { AccountButton } from '@/components/layout/AccountButton'
import { HeaderTools } from '@/components/layout/HeaderTools'
import { TrialBanner } from '@/components/layout/TrialBanner'
import { ApiError } from '@/lib/apiBase'
import { queryKeys } from '@/lib/queryKeys'
import { SettingsDialog } from '@/settings/SettingsDialog'
import { useMe } from '@/settings/useMe'

const SIDEBAR_KEY = 'conxa-sidebar-collapsed'

type BadgeKey = 'releases_waiting' | 'fixes_waiting'
const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: Home },
  { to: '/workflows', label: 'Workflows', icon: PackageCheck, badge: 'releases_waiting' },
  { to: '/approvals', label: 'Approvals', icon: UserPlus },
  { to: '/fleet', label: 'Fleet', icon: Server, badge: 'fixes_waiting' },
  { to: '/impact', label: 'Impact', icon: TrendingUp },
  { to: '/audit', label: 'Audit', icon: ClipboardCheck },
  { to: '/usage', label: 'Usage & billing', icon: CreditCard },
] as const satisfies readonly { to: string; label: string; icon: typeof Home; badge?: BadgeKey }[]

const BUG = { to: '/report-bug', label: 'Report a bug', icon: Bug } as const

function ProductMark() {
  return (
    <span
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-white shadow-sm"
      aria-hidden
    >
      <img src="/conxa-icon.png" alt="" width={24} height={24} className="h-6 w-6 object-contain" />
    </span>
  )
}

function useCounts() {
  const q = useQuery({ queryKey: ['attention', 'counts'], queryFn: () => fetchAttention(true), refetchInterval: 60_000, retry: false })
  return q.data?.counts
}

function NavLink({
  item,
  collapsed,
  count,
  onNavigate,
}: {
  item: { to: string; label: string; icon: typeof Home }
  collapsed: boolean
  count?: number
  onNavigate?: () => void
}) {
  const pathname = usePathname()
  const Icon = item.icon
  const active = pathname === item.to || pathname.startsWith(`${item.to}/`)
  const n = count ?? 0
  return (
    <Link
      href={item.to}
      onClick={onNavigate}
      aria-label={n > 0 ? `${item.label}, ${n} waiting for you` : undefined}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex min-h-11 items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 text-sm outline-none transition-colors md:min-h-0',
        'hover:border-white/8 hover:bg-white/[0.045] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400/70',
        active ? 'border-white/10 bg-white/[0.07] text-white' : 'text-zinc-400',
        collapsed && 'justify-center px-2.5',
      )}
      title={collapsed ? item.label : undefined}
    >
      <span className="relative">
        <Icon className="size-4 shrink-0" aria-hidden />
        {collapsed && n > 0 && <span aria-hidden className="absolute -right-1 -top-1 size-1.5 rounded-full bg-zinc-200" />}
      </span>
      <span className={cn('truncate', collapsed && 'hidden')}>{item.label}</span>
      {!collapsed && n > 0 && (
        <span aria-hidden className="ml-auto rounded-full bg-white/10 px-1.5 text-[11px] tabular-nums text-zinc-200">{n}</span>
      )}
    </Link>
  )
}

function SidebarNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const counts = useCounts()
  return (
    <nav className="flex min-h-0 flex-1 flex-col gap-1.5" aria-label="Primary">
      {NAV.map((item) => (
        <NavLink key={item.to} item={item} collapsed={collapsed} onNavigate={onNavigate} count={'badge' in item ? counts?.[item.badge] : undefined} />
      ))}
      <div className="mt-auto pb-2 pt-3">
        <NavLink item={BUG} collapsed={collapsed} onNavigate={onNavigate} />
      </div>
    </nav>
  )
}

function OrgName({ collapsed }: { collapsed: boolean }) {
  const { me } = useMe()
  if (collapsed) return null
  return (
    <div className="min-w-0">
      <p className="truncate text-sm font-semibold text-white">{me?.workspace.name ?? 'Conxa'}</p>
      <p className="truncate text-xs text-zinc-400">Admin</p>
    </div>
  )
}

function DesktopSidebar({ collapsed, setCollapsed }: { collapsed: boolean; setCollapsed: (v: boolean) => void }) {
  return (
    <aside
      className={cn(
        'hidden border-r border-white/8 bg-[#0d0f12] md:flex md:h-full md:min-h-0 md:flex-col md:transition-[width] md:duration-200',
        collapsed ? 'md:w-20' : 'md:w-54',
      )}
    >
      <div className="flex items-center gap-3 border-b border-white/8 px-4 py-4">
        <Link href="/dashboard" className={cn('flex min-w-0 items-center gap-3', collapsed && 'justify-center')}>
          <ProductMark />
          <OrgName collapsed={collapsed} />
        </Link>
        {!collapsed && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="ml-auto text-zinc-400 hover:bg-white/5 hover:text-white"
            onClick={() => setCollapsed(true)}
            aria-label="Collapse sidebar"
          >
            <ChevronLeft className="size-4" />
          </Button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col px-3 py-4">
        {collapsed && (
          <div className="mb-6 flex justify-center">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-zinc-400 hover:bg-white/5 hover:text-white"
              onClick={() => setCollapsed(false)}
              aria-label="Expand sidebar"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        )}
        <SidebarNav collapsed={collapsed} />
      </div>
      <AccountButton collapsed={collapsed} />
    </aside>
  )
}

export function AppChrome({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const meQ = useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, retry: false })
  const code = meQ.error instanceof ApiError ? meQ.error.code : undefined

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(SIDEBAR_KEY) === 'true')
  }, [])

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_KEY, collapsed ? 'true' : 'false')
  }, [collapsed])

  // An employee email never sees the dashboard; an unfinished company profile goes back to the form.
  useEffect(() => {
    if (code === 'employee_email') router.replace('/employee-email')
    else if (code === 'profile_incomplete') router.replace('/onboarding')
  }, [code, router])

  if (meQ.isPending || code === 'employee_email' || code === 'profile_incomplete') {
    return <div className="h-dvh bg-[#0a0c0f]" aria-busy="true" />
  }

  return (
    <div className="h-dvh overflow-hidden bg-[#0a0c0f] text-zinc-100">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(255,255,255,0.05),_transparent_40%),linear-gradient(180deg,_#0f1115_0%,_#090b0d_100%)]" />
        <div
          className="absolute inset-0 opacity-[0.18]"
          style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)', backgroundSize: '24px 24px' }}
        />
      </div>

      <div className="flex h-full min-h-0">
        <DesktopSidebar collapsed={collapsed} setCollapsed={setCollapsed} />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Mobile-only top bar; on desktop the page header carries Refresh and the bell */}
          <header className="sticky top-0 z-30 border-b border-white/8 bg-[#0b0d10]/88 backdrop-blur md:hidden">
            <div className="flex min-h-14 items-center gap-3 px-4 sm:px-6">
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                <SheetTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    className="min-h-11 min-w-11 border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08] md:hidden"
                    aria-label="Open navigation"
                  >
                    <Menu className="size-4" />
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="flex w-[18rem] flex-col border-white/10 bg-[#0d0f12] p-0 text-zinc-100">
                  <SheetHeader className="border-b border-white/8 px-4 py-4 text-left">
                    <div className="flex items-center gap-3">
                      <ProductMark />
                      <div>
                        <SheetTitle className="text-white">{meQ.data?.workspace.name ?? 'Conxa'}</SheetTitle>
                        <SheetDescription className="text-zinc-400">Admin</SheetDescription>
                      </div>
                    </div>
                  </SheetHeader>
                  <div className="flex min-h-0 flex-1 flex-col px-3 py-4">
                    <SidebarNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
                  </div>
                  <AccountButton onOpen={() => setMobileOpen(false)} />
                </SheetContent>
              </Sheet>

              <div className="flex-1" />
              <HeaderTools />
            </div>
          </header>

          <TrialBanner />

          <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
        </div>
      </div>
      <Suspense fallback={null}>
        <SettingsDialog />
      </Suspense>
    </div>
  )
}
