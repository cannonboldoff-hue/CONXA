// Pure shell logic (no React, no `@/` imports) so node:test can load it.
export type ShellMode = 'chat' | 'builder'
export const HOME: Record<ShellMode, string> = { chat: '/chat', builder: '/new' }
export const MODE_STORAGE_KEY = 'conxa-shell-mode'

const under = (p: string, base: string) => p === base || p.startsWith(base + '/')

export function modeForPath(p: string): ShellMode | null {
  const sign = /^\/sign-in\/[^/]+\/(chat|builder)\/?$/.exec(p)
  if (sign) return sign[1] as ShellMode
  if (['/chat', '/my-workflows', '/my-applications', '/schedule', '/group-sign-in'].some((b) => under(p, b))) return 'chat'
  if (['/new', '/w', '/workflows', '/groups', '/edit', '/human-edit', '/app-maps', '/publish'].some((b) => under(p, b))) {
    return 'builder'
  }
  return null
}

export type ModeMe = {
  is_admin: boolean
  roles: { builder: boolean; runner: boolean }
  groups: Record<string, string[]>
  can_chat?: boolean
  can_build?: boolean
}

/** Which tabs a person sees. `undefined` (offline / not read yet) shows both: the server is the judge. */
export function allowedModes(me: ModeMe | undefined): ShellMode[] {
  if (!me) return ['chat', 'builder']
  const chat = me.can_chat ?? (me.is_admin || me.roles.runner || Object.values(me.groups).some((p) => p.includes('run')))
  const build = me.can_build ?? (me.is_admin || me.roles.builder)
  return [...(chat ? (['chat'] as const) : []), ...(build ? (['builder'] as const) : [])]
}

export function loadMode(): ShellMode {
  try {
    return window.localStorage.getItem(MODE_STORAGE_KEY) === 'builder' ? 'builder' : 'chat'
  } catch {
    return 'chat'
  }
}

export function saveMode(m: ShellMode) {
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, m)
  } catch {
    /* per-viewer convenience only */
  }
}

export function listProgress(row: number, total: number, done: number, failed: number): string {
  return `Row ${row} of ${total} · ${done} done · ${failed} failed · ${Math.max(total - done - failed, 0)} left`
}

export function syncAgo(thenMs: number, nowMs: number): string {
  const s = (nowMs - thenMs) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  const t = new Date(thenMs)
  if (t.toDateString() === new Date(nowMs).toDateString()) {
    return `at ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
  }
  return t.toLocaleDateString()
}
