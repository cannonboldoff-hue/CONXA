"use strict";
// Reading a workspace's pack: its groups and the key an app's bookkeeping is filed under.

const fs = require("fs");
const path = require("path");
const sessionBucket = require("../sign_in/session_bucket");
const { CONXA_DIR } = require("./settings");

function _loadPack(workspace_id) {
  const packPath = path.join(CONXA_DIR, "skill-packs", workspace_id, "pack.json");
  try { return JSON.parse(fs.readFileSync(packPath, "utf8")); } catch (_) { return {}; }
}

// Resolve a workspace's WorkflowGroup from pack.json's `groups` block. null means the pack has no
// `groups` (built before Workflow Groups) or not this group — getAuthContext reports that as a
// pack that needs rebuilding; captureReAuth and target_hosts.js treat it as "no group info".
// A group app's bookkeeping key (validation stamp, expired mark, landing hint). Its cookies live in the bucket file —
// see session_bucket.js.
const _appKey = (workspace_id, app, bucket) => sessionBucket.appKey(workspace_id, app.id, bucket);

function _resolveGroup(workspace_id, groupId) {
  const pack = _loadPack(workspace_id);
  const groups = Array.isArray(pack.groups) ? pack.groups : [];
  if (groups.length === 0) return null;
  if (groupId) return groups.find((g) => g.id === groupId) || null;
  return groups[0];
}

module.exports = { _appKey, _resolveGroup };
