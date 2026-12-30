// Pure logic (no React, no `@/` imports) so node:test can load it.

type Choice = { group: { id: string; name: string } }

/**
 * The group New workflow does not need to ask about: the one the draft names, or the only one the person may build in.
 * Undefined means ask. `groups` is already limited to the ones they may build in.
 */
export function settledGroup<G extends Choice>(groups: G[], draft: { group?: string; group_id?: string } | null): G | undefined {
  // A group page's draft carries the group's id, a chat's draft only its name.
  const drafted = groups.find((g) => (draft?.group_id ? g.group.id === draft.group_id : g.group.name === draft?.group))
  return drafted ?? (groups.length === 1 ? groups[0] : undefined)
}
