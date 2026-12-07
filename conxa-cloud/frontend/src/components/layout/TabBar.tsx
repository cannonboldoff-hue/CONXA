'use client'

import { useCallback, useRef } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { cn } from '@/lib/utils'

export type TabDef = { id: string; label: string; count?: number }

/** URL-driven underline tabs. The chosen tab lives in `?tab=`; the first tab is the default. */
export function TabBar({ tabs, param = 'tab', className }: { tabs: TabDef[]; param?: string; className?: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const current = search.get(param)
  const active = tabs.some((t) => t.id === current) ? current! : tabs[0]!.id

  const pick = useCallback(
    (id: string) => {
      const p = new URLSearchParams(search.toString())
      p.set(param, id)
      router.replace(`${pathname}?${p.toString()}`, { scroll: false })
    },
    [param, pathname, router, search],
  )

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null
    if (next === null) return
    e.preventDefault()
    const n = (next + tabs.length) % tabs.length
    refs.current[n]?.focus()
    pick(tabs[n]!.id)
  }

  return (
    <div role="tablist" className={cn('flex gap-5 overflow-x-auto shadow-[inset_0_-1px_0_rgba(255,255,255,0.08)]', className)}>
      {tabs.map((t, i) => {
        const on = t.id === active
        return (
          <button
            key={t.id}
            ref={(el) => { refs.current[i] = el }}
            role="tab"
            type="button"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => pick(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              'min-h-11 shrink-0 border-b-2 px-0.5 text-sm outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400/70 md:min-h-9',
              on ? 'border-cyan-400 font-medium text-zinc-50' : 'border-transparent text-zinc-400 hover:text-zinc-100',
            )}
          >
            {t.label}
            {t.count !== undefined && <span className="ml-1.5 text-[11px] tabular-nums text-zinc-400">{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Current tab id for a TabBar with the same tabs. */
export function useActiveTab(ids: string[], param = 'tab'): string {
  const v = useSearchParams().get(param)
  return v && ids.includes(v) ? v : ids[0]!
}
