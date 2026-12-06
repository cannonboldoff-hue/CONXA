'use client'

import { useEffect } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { fetchWorkflowsSummary, type Range } from '@/api/adminApi'

/**
 * The summary row for one workflow. `groupParam === '-'` means "find the group for me"; a wrong group in the
 * URL is corrected in place, keeping the rest of the address.
 */
export function useWorkflowRow(groupParam: string, skillSlug: string, range: Range) {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const q = useQuery({
    queryKey: ['workflows-summary', range, groupParam === '-' ? '' : groupParam],
    queryFn: () => fetchWorkflowsSummary(range, groupParam === '-' ? undefined : groupParam),
    retry: false,
  })
  const row = q.data?.rows.find((r) => r.skill_slug === skillSlug)
  // The group filter may hide a workflow that lives elsewhere: look again without it.
  const wide = useQuery({
    queryKey: ['workflows-summary', range, ''],
    queryFn: () => fetchWorkflowsSummary(range),
    enabled: q.isSuccess && !row && groupParam !== '-',
    retry: false,
  })
  const found = row ?? wide.data?.rows.find((r) => r.skill_slug === skillSlug)

  useEffect(() => {
    if (!found || found.group_id === groupParam) return
    const parts = pathname.split('/')
    parts[2] = encodeURIComponent(found.group_id)
    const qs = search.toString()
    router.replace(`${parts.join('/')}${qs ? `?${qs}` : ''}`)
  }, [found, groupParam, pathname, router, search])

  const done = q.isSuccess && (groupParam === '-' || !!row || wide.isSuccess)
  return { row: found, isPending: q.isPending || (q.isSuccess && !row && groupParam !== '-' && wide.isPending), isError: q.isError, error: q.error, notFound: done && !found, refetch: q.refetch }
}
