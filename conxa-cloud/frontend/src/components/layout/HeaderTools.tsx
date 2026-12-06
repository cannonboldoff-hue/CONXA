'use client'

import { NotificationBell } from '@/components/layout/NotificationBell'
import { RefreshButton } from '@/components/layout/RefreshButton'

export function HeaderTools() {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <RefreshButton />
      <NotificationBell />
    </div>
  )
}
