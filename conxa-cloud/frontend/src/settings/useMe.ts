'use client'

import { useQuery } from '@tanstack/react-query'
import { fetchMe, type MeResponse } from '@/api/productApi'
import { queryKeys } from '@/lib/queryKeys'

export function displayName(me?: MeResponse): string {
  if (!me) return 'You'
  const full = [me.user.first_name, me.user.last_name].filter(Boolean).join(' ').trim()
  return full || me.user.name || me.user.email?.split('@')[0] || 'You'
}

/** The signed-in admin. Shares one cache entry with the shell's gate. */
export function useMe() {
  const q = useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, retry: false })
  return { me: q.data, query: q }
}
