import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import { notificationList, notificationMarkAllRead, notificationMarkRead, type NoticeRow } from '@/api/notificationsApi'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { syncAgo } from '@/lib/shellMode'

/** The bell: what needs the person, newest first. A row opens the page it is about. The popover is a
 * dialog, so the native browser view steps aside while it is open. */
export function NotificationBell() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['notices'], queryFn: notificationList, retry: false, refetchInterval: 60_000 })
  const set = (d: unknown) => qc.setQueryData(['notices'], d)
  const read = useMutation({ mutationFn: (ids: string[]) => notificationMarkRead(ids), onSuccess: set })
  const readAll = useMutation({ mutationFn: notificationMarkAllRead, onSuccess: set })
  const notices = q.data?.notices ?? []
  const unread = q.data?.unread ?? 0

  const pick = (n: NoticeRow) => {
    if (!n.read_at) read.mutate([n.id])
    setOpen(false)
    if (/^\/[A-Za-z0-9/_.~%-]*$/.test(n.route)) navigate(n.route)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          title="Notifications"
          className="app-region-no-drag relative text-zinc-400 hover:bg-white/8 hover:text-white"
        >
          <Bell className="size-4" />
          {unread > 0 && (
            <span aria-hidden className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-white/[0.12] px-1 text-center text-[11px] leading-4 text-[#e8e6e3]">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
          <h2 className="text-sm font-medium text-[#e8e6e3]">Notifications</h2>
          <Button variant="ghost" size="sm" disabled={unread === 0 || readAll.isPending} onClick={() => readAll.mutate()}>
            Mark all as read
          </Button>
        </div>
        {notices.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-[#8e8e8e]">Nothing new.</p>
        ) : (
          <ul className="max-h-96 overflow-y-auto py-1">
            {[...notices].sort((a, b) => b.created_at - a.created_at).map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => pick(n)}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left outline-none hover:bg-white/[0.04] focus-visible:bg-white/[0.06]"
                >
                  <span aria-label={n.read_at ? undefined : 'Unread'} className="mt-1 w-3 shrink-0 text-[10px] text-[#e8e6e3]">{n.read_at ? '' : '●'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm text-[#e8e6e3]">{n.text}</span>
                    <span className="block text-xs text-[#8e8e8e]">{syncAgo(n.created_at, Date.now())}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
