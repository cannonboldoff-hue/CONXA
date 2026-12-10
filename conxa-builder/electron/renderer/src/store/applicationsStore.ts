import { create } from 'zustand'
import type { QueryClient } from '@tanstack/react-query'
import { cmd } from '@/lib/ipc'

export type AppState = 'signed_in' | 'unconfirmed' | 'expired' | 'missing' | 'unknown'
export type App = { id: string; name: string; state: AppState; checked_at?: number }
export type Row = { group: string; group_id: string; workspace_id: string; skill: string; apps: App[] }
export type Data = { groups: Row[]; checked_at: number | null }

export const APPS_KEY = ['my-applications']
export const appKey = (r: Row, a: App) => `${r.workspace_id}:${r.group_id}:${a.id}`

/** Which apps are being tried on their real site right now, so every button and the launch check agree. */
export const useApplicationsStore = create<{ checking: ReadonlySet<string>; failed: boolean }>(() => ({ checking: new Set(), failed: false }))

const mark = (keys: string[], on: boolean) =>
  useApplicationsStore.setState((s) => {
    const next = new Set(s.checking)
    keys.forEach((k) => (on ? next.add(k) : next.delete(k)))
    return { checking: next }
  })

/** Tries one app of a group on its real site (or every app of the group when `app` is left out) and writes the answer
 *  into the page's data. Calls may overlap: each one marks and clears only its own apps. */
export async function checkApplications(qc: QueryClient, row: Row, app?: App): Promise<void> {
  const targets = app ? [app] : row.apps
  const keys = targets.map((a) => appKey(row, a))
  mark(keys, true)
  try {
    const d = await cmd<Data>('my_applications', { check: true, workspace_id: row.workspace_id, group_id: row.group_id, ...(app ? { app_id: app.id } : {}) })
    const fresh = d.groups.find((g) => g.workspace_id === row.workspace_id && g.group_id === row.group_id)
    if (!fresh || !d.checked_at) throw new Error('no answer')
    qc.setQueryData<Data>(APPS_KEY, (old) => old && {
      ...old,
      groups: old.groups.map((g) => g.workspace_id !== row.workspace_id || g.group_id !== row.group_id ? g
        : { ...g, apps: g.apps.map((a) => {
          const f = targets.some((t) => t.id === a.id) ? fresh.apps.find((x) => x.id === a.id) : undefined
          return f ? { ...a, state: f.state, checked_at: d.checked_at! } : a
        }) }),
    })
    useApplicationsStore.setState({ failed: false })
  } catch {
    useApplicationsStore.setState({ failed: true })
  } finally {
    mark(keys, false)
  }
}

/** A sign-in the engine already proved on the real site: show it as signed in now, with no second check. */
export function markSignedIn(qc: QueryClient, row: Row, app: App): void {
  const now = Math.floor(Date.now() / 1000)
  qc.setQueryData<Data>(APPS_KEY, (old) => old && {
    ...old,
    groups: old.groups.map((g) => g.workspace_id !== row.workspace_id || g.group_id !== row.group_id ? g
      : { ...g, apps: g.apps.map((a) => a.id === app.id ? { ...a, state: 'signed_in' as const, checked_at: now } : a) }),
  })
}

/** Once per launch: lists the apps, then tries each group's saved sign-ins on their real sites. */
export async function checkOnLaunch(qc: QueryClient): Promise<void> {
  const d = await qc.fetchQuery({ queryKey: APPS_KEY, queryFn: () => cmd<Data>('my_applications', {}), staleTime: Infinity })
  await Promise.all(d.groups.map((g) => checkApplications(qc, g)))
}
