'use client'

import { useCallback } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { Range } from '@/api/adminApi'

export const RANGES: Array<{ value: Range; label: string; long: string }> = [
  { value: '7d', label: '7d', long: 'Last 7 days' },
  { value: '30d', label: '30d', long: 'Last 30 days' },
  { value: '90d', label: '90d', long: 'Last 90 days' },
]

const VALID = new Set(RANGES.map((r) => r.value))

/**
 * The selected time range, held in the URL rather than in component state.
 *
 * An operator who spots something odd needs to be able to send the link to a colleague and
 * have them see the same window; range in local state produces a URL that shows a different
 * picture to whoever opens it.
 */
export function useRange(): [Range, (next: Range) => void] {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  const raw = params.get('range') ?? ''
  const range = (VALID.has(raw as Range) ? raw : '7d') as Range

  const setRange = useCallback(
    (next: Range) => {
      const search = new URLSearchParams(params.toString())
      search.set('range', next)
      router.replace(`${pathname}?${search.toString()}`, { scroll: false })
    },
    [params, pathname, router],
  )

  return [range, setRange]
}

/** "this week" / "in the last 30 days" for sentences. */
export function rangeWord(range: Range): string {
  return range === '7d' ? 'this week' : range === '30d' ? 'in the last 30 days' : 'in the last 90 days'
}

export function rangeLongLabel(range: Range): string {
  return RANGES.find((r) => r.value === range)?.long ?? 'Last 7 days'
}
