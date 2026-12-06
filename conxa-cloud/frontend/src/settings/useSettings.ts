'use client'

import { useCallback } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { create } from 'zustand'

export const SETTINGS_TABS = ['account', 'company', 'ai', 'alerts', 'about'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

/** Unsaved-edit flag shared by the tabs so the dialog can ask before closing. */
export const useSettingsDirty = create<{ dirty: boolean; setDirty: (v: boolean) => void }>((set) => ({
  dirty: false,
  setDirty: (dirty) => set({ dirty }),
}))

/** Open or closed lives in the URL only (`?settings=ai`), so Back closes it and links deep-link into it. */
export function useSettings() {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const raw = search.get('settings')
  const tab = (SETTINGS_TABS as readonly string[]).includes(raw ?? '') ? (raw as SettingsTab) : null

  const withParam = useCallback(
    (value: string | null) => {
      const p = new URLSearchParams(search.toString())
      if (value) p.set('settings', value)
      else p.delete('settings')
      const q = p.toString()
      return q ? `${pathname}?${q}` : pathname
    },
    [pathname, search],
  )
  const open = useCallback((t: SettingsTab) => router.push(withParam(t), { scroll: false }), [router, withParam])
  const switchTab = useCallback((t: SettingsTab) => router.replace(withParam(t), { scroll: false }), [router, withParam])
  const close = useCallback(() => router.replace(withParam(null), { scroll: false }), [router, withParam])
  return { tab, open, switchTab, close }
}
