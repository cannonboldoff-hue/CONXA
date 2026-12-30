"use strict";
// The tools about runs and this engine: cancel_execution, get_execution_status and get_runtime_status.

const path = require("path");
const fs = require("fs");
const runRegistry = require("../runs/run_registry");
const { CONXA_DIR, RUNTIME_VERSION, INSTALL_ID, MAX_RECOVERY_TIER, AGENT_RECOVERY_ENABLED } = require("./settings");
const { getSkillIndex } = require("./skill_index");
const { getUpdateGate } = require("./startup");
const { _discardPark } = require("./parks");
const { text } = require("./replies");

// ── cancel_execution ─────────────────────────────────────────────────────────
// RT-3: with multiple runs possibly active at once, a bare call (no run_id) is only ever
// unambiguous when exactly one run is active — cancelling "the" run is otherwise a guess that
// could kill a sibling chat's execution instead of the caller's own. An unknown run_id is
// reported rather than silently ignored, so a stale id from an earlier response doesn't look
// like a successful cancel.
async function cancelExecution(args) {
    const requestedId = args.run_id ? String(args.run_id) : null;
    const active = runRegistry.list();

    if (requestedId) {
      let ok = runRegistry.requestCancel(requestedId);
      // A run paused for a person's yes is no longer active but still holds the run slot: let it go now.
      const parkedKey = ok ? null : require("../recovery/recovery_park").keyForRun(requestedId);
      if (parkedKey) { await _discardPark(parkedKey, "cancelled"); ok = true; }
      return text(JSON.stringify(ok
        ? { cancelled: true, run_id: requestedId }
        : { cancelled: false, reason: "no active run with that run_id", run_id: requestedId, active_runs: active }));
    }

    if (active.length === 0) return text('{"cancelled":false,"reason":"no active execution"}');
    if (active.length === 1) {
      runRegistry.requestCancel(active[0].run_id);
      return text(JSON.stringify({ cancelled: true, run_id: active[0].run_id }));
    }
    return text(JSON.stringify({
      cancelled: false,
      reason: "multiple executions are active — pass run_id to cancel a specific one",
      active_runs: active,
    }));
}

// ── get_execution_status ─────────────────────────────────────────────────────
async function getExecutionStatus(args) {
    if (args.run_id) {
      // One run, wherever it is: running, waiting for sign-in, or recently finished (with how it ended).
      const runId = String(args.run_id);
      // wait_seconds: hold the answer until the run ends (or the time is up), so an agent asks once, not every 2 s.
      const until = Date.now() + Math.min(Math.max(Number(args.wait_seconds) || 0, 0), 300) * 1000;
      const live = () => { const s = runRegistry.status(runId); return s && (s.state === "running" || s.state === "awaiting_auth"); };
      while (Date.now() < until && live()) await new Promise((r) => setTimeout(r, 500));
      return text(JSON.stringify(runRegistry.status(runId)
        || { state: "unknown", run_id: runId, reason: "no running, waiting or recently finished run with that run_id" }));
    }
    return text(JSON.stringify({
      active_runs: runRegistry.list(),
      awaiting_auth: runRegistry.listAwaitingAuth(),
      recent: runRegistry.listRecent(),
    }));
}

// ── get_runtime_status ───────────────────────────────────────────────────────
async function getRuntimeStatus() {
    const chromiumBase = path.join(CONXA_DIR, "chromium");
    const revFile = path.join(chromiumBase, ".revision");
    let chromiumRevision = null;
    if (fs.existsSync(revFile)) {
      chromiumRevision = fs.readFileSync(revFile, "utf8").trim() || null;
    } else if (fs.existsSync(chromiumBase)) {
      chromiumRevision = fs.readdirSync(chromiumBase).find(d => d.startsWith("chromium-")) || null;
    }

    // NOTE: the old `update_pending` field (update-pending.json) is gone — nothing
    // has written that file since the manifest-driven self-update replaced the
    // .bat/.bak update dance, so it always reported null.

    const packsMap = {};
    for (const entry of Object.values(getSkillIndex())) {
      const ws = entry.workspace_id;
      if (!packsMap[ws]) {
        packsMap[ws] = {
          workspace_id: ws,
          skill_pack_version: entry.pack?.skill_pack_version || "unknown",
          required_runtime: entry.pack?.required_runtime || "unknown",
          skills: [],
        };
      }
      packsMap[ws].skills.push(entry.slug);
    }

    return text(JSON.stringify({
      runtime_version: RUNTIME_VERSION,
      staged_runtime_version: getUpdateGate().staged,
      chromium_revision: chromiumRevision,
      platform: process.platform,
      install_id: INSTALL_ID,
      conxa_dir: CONXA_DIR,
      max_recovery_tier: MAX_RECOVERY_TIER,
      agent_recovery_enabled: AGENT_RECOVERY_ENABLED,
      skill_packs: Object.values(packsMap),
    }, null, 2));
}

module.exports = { cancelExecution, getExecutionStatus, getRuntimeStatus };
