import { apiFetch, json } from '@/lib/apiBase'

export type Notice = { id: string; kind: string; text: string; route: string; created_at: number; read: boolean; resolved?: boolean }
export type Notices = { notices: Notice[]; unread: number }

export const listNotices = (): Promise<Notices> => apiFetch('/notifications').then((r) => json<Notices>(r))

/** `ids` omitted marks every line read. */
export const markNoticesRead = (ids?: string[]): Promise<Notices> =>
  apiFetch('/notifications/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: ids ?? null }),
  }).then((r) => json<Notices>(r))
