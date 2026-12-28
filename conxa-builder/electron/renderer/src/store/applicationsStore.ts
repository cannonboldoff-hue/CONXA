import { create } from 'zustand'
import type { QueryClient } from '@tanstack/react-query'
import { cmd } from '@/lib/ipc'
import { appKey, keepKnown } from '@/lib/applications'
import { checkGroupAppAuth, fetchGroups, getGroupAuthStatus } from '@/api/groupsApi'

export type AppState = 'signed_in' | 'unconfirmed' | 'expired' | 'missing' | 'unknown'
export type App = { id: string; name: string; state: AppState; checked_at?: number }
export type Row = { group: string; group_id: string; workspace_id: string; skill: string; apps: App[] }
export type Data = { groups: Row[]; checked_at: number | null }

/** The words for a sign-in's state, the same on My applications and a group's Applications. */
export const WORDS: Record<AppState, { text: string; tone: string }> = {
  signed_in: { text: 'Signed in', tone: 'text-status-ok' },
  unconfirmed: { text: 'Could not confirm the sign-in. Check again, or sign in', tone: 'text-status-warn' },
  expired: { text: 'Sign in again', tone: 'text-status-warn' },
  missing: { text: 'Not signed in', tone: 'text-status-error' },
  unknown: { text: 'Not checked', tone: 'text-[#8e8e8e]' },
}

export const APPS_KEY = ['my-applications']
export { appKey }

/** The one way My applications is loaded, by the page and by the launch check. */
export const applicationsQuery = (qc: QueryClient) => ({
  queryKey: APPS_KEY,
  queryFn: async () => {
    const fresh = await cmd<Data>('my_applications', {})
    return keepKnown(fresh, qc.getQueryData<Data>(APPS_KEY))
  },
  staleTime: Infinity,
})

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

export const groupAppKey = (groupId: string, appId: string) => `group:${groupId}:${appId}`

/** Checks a group's recording sign-ins (one app when `appId` is given, else all of `appIds`). The marks live in this
 *  store, so the check still shows after leaving the group page. Throws when the check could not be done. */
export async function checkGroupApps(qc: QueryClient, groupId: string, appIds: string[], appId?: string): Promise<void> {
  const keys = (appId ? [appId] : appIds).map((id) => groupAppKey(groupId, id))
  mark(keys, true)
  try {
    const d = await checkGroupAppAuth(groupId, appId)
    qc.setQueryData(['group-auth-status', groupId], d.auth)
    void qc.invalidateQueries({ queryKey: ['groups'] })
    void qc.invalidateQueries({ queryKey: ['group', groupId] })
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

async function checkRunSignIns(qc: QueryClient): Promise<void> {
  const d = await qc.fetchQuery(applicationsQuery(qc))
  await Promise.all(d.groups.map((g) => checkApplications(qc, g)))
}

// One group at a time: each check opens a hidden browser, and the computer may be small.
async function checkRecordingSignIns(qc: QueryClient): Promise<void> {
  for (const g of (await fetchGroups()).groups) {
    try {
      const ids = (await getGroupAuthStatus(g.id)).apps.filter((a) => a.captured_at).map((a) => a.id)
      if (ids.length) await checkGroupApps(qc, g.id, ids)
    } catch {
      // What was known before stays; one group's failure does not stop the others.
    }
  }
}

/** Once per launch: tries the sign-ins runs use (My applications), then the ones recording uses (each group). */
export async function checkOnLaunch(qc: QueryClient): Promise<void> {
  await checkRunSignIns(qc).catch(() => {})
  await checkRecordingSignIns(qc)
}
