'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import { listNotices, markNoticesRead, type Notice } from '@/api/noticesApi'
import { Button } from '@/components/ui/button'

const KEY = ['notices']

function ago(ms: number): string {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60_000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

/** The admin's bell: what needs the admin, newest first. A line opens the page it is about. */
export function NotificationBell() {
  const qc = useQueryClient()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const q = useQuery({ queryKey: KEY, queryFn: listNotices, retry: false, refetchInterval: 60_000 })
  const read = useMutation({ mutationFn: markNoticesRead, onSuccess: (d) => qc.setQueryData(KEY, d) })
  const notices = q.data?.notices ?? []
  const unread = q.data?.unread ?? 0

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  // Not an admin (or signed out): the server says 403, and there is no bell to show.
  if (q.isError) return null

  const pick = (n: Notice) => {
    if (!n.read) read.mutate([n.id])
    setOpen(false)
    if (/^\/[A-Za-z0-9/_.~%-]*$/.test(n.route)) router.push(n.route)
  }

  return (
    <div ref={box} className="relative">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="relative text-zinc-400 hover:bg-white/[0.06] hover:text-white"
      >
        <Bell className="size-4" aria-hidden />
        {unread > 0 && (
          <span aria-hidden className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-cyan-400 px-1 text-center text-[11px] font-medium leading-4 text-black">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </Button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="absolute right-0 top-full z-50 mt-2 w-80 rounded-lg border border-white/10 bg-[#0d0f12] shadow-xl">
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
            <h2 className="text-sm font-medium text-zinc-100">Notifications</h2>
            <Button variant="ghost" size="sm" disabled={unread === 0 || read.isPending} onClick={() => read.mutate(undefined)}>
              Mark all as read
            </Button>
          </div>
          {notices.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-zinc-500">Nothing new.</p>
          ) : (
            <ul className="max-h-96 overflow-y-auto py-1">
              {notices.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => pick(n)} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline-none">
                    <span aria-label={n.read ? undefined : 'Unread'} className="mt-1 w-3 shrink-0 text-[10px] text-cyan-400">{n.read ? '' : '●'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-zinc-100">{n.text}</span>
                      <span className="block text-xs text-zinc-500">{ago(n.created_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
