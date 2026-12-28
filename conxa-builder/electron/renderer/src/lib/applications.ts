import type { App, Data, Row } from '@/store/applicationsStore'

export const appKey = (r: Row, a: App) => `${r.workspace_id}:${r.group_id}:${a.id}`

/** A reloaded list with what this page already knows about each app. Every check and sign-in is written there first, so
 *  the engine's own list may be older. */
export function keepKnown(fresh: Data, old: Data | undefined): Data {
  const known = new Map((old?.groups ?? []).flatMap((g) => g.apps.map((a) => [appKey(g, a), a] as const)))
  return { ...fresh, groups: fresh.groups.map((g) => ({ ...g, apps: g.apps.map((a) => {
    const k = known.get(appKey(g, a))
    return k && k.state !== 'unknown' ? { ...a, state: k.state, checked_at: k.checked_at } : a
  }) })) }
}
