import { cmd } from '@/lib/ipc'

/** `route` is always an in-app path matching /^\/[A-Za-z0-9/_.~%-]*$/. Push event: `{phase:'notice', notice: NoticeRow}`. */
export type NoticeRow = {
  id: string
  kind: string
  text: string
  route: string
  created_at: number
  read_at: number | null
  source: 'local' | 'cloud'
}

export type NoticeList = { notices: NoticeRow[]; unread: number }

export const notificationList = () => cmd<NoticeList>('notification_list')
export const notificationMarkRead = (ids: string[]) => cmd<NoticeList>('notification_mark_read', { ids })
export const notificationMarkAllRead = () => cmd<NoticeList>('notification_mark_all_read')
