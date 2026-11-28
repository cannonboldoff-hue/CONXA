"use strict";
/**
 * Which installed workflows this signed-in person may run, per workspace, as the cloud says.
 *
 * This is a courtesy filter, not the security boundary: what reaches a computer at all is
 * decided by the filtered workflow sync. So when the cloud cannot be reached the list is left
 * as it is, and when the cloud says this person has no access to a workspace its workflows
 * are hidden.
 */
const TTL_MS = 60_000;

function createCatalog(fetchCatalog) {
  const cache = new Map(); // workspace_id -> { at, value }

  async function forWorkspace(workspaceId) {
    const hit = cache.get(workspaceId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    let value;
    try {
      value = await fetchCatalog(workspaceId);
    } catch (e) {
      if (e && e.status === 403) value = { all: false, skills: [] };
      else return { all: true, skills: [] };
    }
    cache.set(workspaceId, { at: Date.now(), value });
    return value;
  }

  async function allows(skill, workspaceId) {
    if (!workspaceId) return true;
    const entry = await forWorkspace(workspaceId);
    return entry.all || entry.skills.includes(skill);
  }

  // Skills as the runtime lists them: [{ skill, workspace_id, ... }].
  async function filter(skills) {
    const out = [];
    for (const item of skills || []) {
      if (await allows(item.skill, item.workspace_id)) out.push(item);
    }
    return out;
  }

  return { allows, filter, clear: () => cache.clear() };
}

module.exports = { createCatalog };
