"use strict";
// The sign-in tools: check_sign_ins and authenticate.

const authManager = require("../sign_in/auth_manager");
const { getAuthContext, awaitAuthPending, describeAuthWait, getGroupAuthStatus, _resolveGroup: resolveGroup } = require("../browser");
const runRegistry = require("../runs/run_registry");
const { log } = require("./logger");
const { _resolveSkill } = require("./skill_index");
const { text, err } = require("./replies");
const { _joinNames, _visitedApps } = require("./sign_in_wait");

// ── check_sign_ins ───────────────────────────────────────────────────────────
// Each app of a skill's group as signed_in / expired / missing, from saved sign-ins only; opens nothing (the app's
// "My applications" page). Its own tool, not an `authenticate` option: an older engine must answer "unknown tool"
// here, never open sign-in windows.
async function checkSignIns(args) {
    const entry = _resolveSkill(String(args.skill || ""), args.workspace_id ? String(args.workspace_id) : null);
    if (!entry) return err(`Skill not found: ${args.skill}. Call list_skills first.`);
    const group = resolveGroup(entry.workspace_id, entry.manifest && entry.manifest.group_id);
    const apps = group ? await getGroupAuthStatus(entry.workspace_id, group, authManager,
      { bucket: args._bucket, logFn: log, live: args.live === true, appId: args.app_id ? String(args.app_id) : undefined }) : [];
    return text(JSON.stringify({ apps }));
}

// ── authenticate ─────────────────────────────────────────────────────────────
// Opens sign-in windows for whatever a skill needs and blocks (bounded) until the user finishes.
// Idempotent: a second call while a window is still open just re-waits on that same window.
async function authenticate(args) {
    const entry = args.skill ? _resolveSkill(String(args.skill), args.workspace_id ? String(args.workspace_id) : null) : null;
    if (args.skill && !entry) return err(`Skill not found: ${args.skill}. Call list_skills first.`);
    const workspaceId = entry ? entry.workspace_id : (args.workspace_id ? String(args.workspace_id) : "");
    if (!workspaceId) return err("Pass skill (preferred) or workspace_id. Call list_skills first.");
    const waitMs = Math.min(Math.max(Number(args.wait_seconds) || 45, 1), 600) * 1000;
    const authOpts = {
      headless: false, logFn: log, authOnly: true,
      runId: `auth_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      groupId: entry && entry.manifest && entry.manifest.group_id,
      visitedAppIds: entry ? _visitedApps([entry]) : undefined,
      bucket: args._bucket,
      appId: args.app_id ? String(args.app_id) : undefined,
      force: args.force === true,
    };
    // AUTH-1: hosts the recording visited that no group app covers — never blocks, but the agent can
    // tell the user to already be signed in there instead of the run dying at that login wall.
    const _unclaimed = entry && Array.isArray(entry.manifest.unclaimed_hosts) ? entry.manifest.unclaimed_hosts : [];
    const _unclaimedNote = _unclaimed.length
      ? { unclaimed_hosts: _unclaimed, warning: `This workflow also visits ${_joinNames(_unclaimed)}, which has no sign-in set up. If it needs a login there, make sure you are already signed in — Conxa cannot check it beforehand.` }
      : {};
    // A run already asked for (paused for this sign-in, or started by it) runs on its own: calling execute_skill
    // again would do the work twice.
    const pending = [...runRegistry.listAwaitingAuth(), ...runRegistry.list()]
      .find((r) => (entry ? r.skill === entry.slug : r.workspace_id === workspaceId));
    const signedIn = { status: "signed_in", ..._unclaimedNote, next: pending
      ? `Everything needed is signed in. The workflow already asked for (run_id: ${pending.run_id}) starts on its own — do not call execute_skill again. Follow it with get_execution_status (run_id: ${pending.run_id}, wait_seconds: 120).`
      : "Everything needed is signed in — call execute_skill." };
    try {
      let r = await getAuthContext(workspaceId, authManager, authOpts);
      if (r.authenticated) return text(JSON.stringify(signedIn));
      if (r.refused) return err(r.message);
      const waited = await awaitAuthPending(r, { timeoutMs: waitMs });
      if (waited.every((w) => w.outcome === "captured")) {
        // force only opens the window; the sign-in just captured is checked normally, else this reopens a signed-out window.
        r = await getAuthContext(workspaceId, authManager, { ...authOpts, force: false });
        // A captured sign-in can still carry a Prover warning (the saved session didn't check out
        // in a fresh probe) — additive field, never changes `status`, so existing callers reading
        // just that are unaffected.
        const proveWarnings = waited.map((w) => w.message).filter(Boolean);
        const warned = proveWarnings.length ? { login_warnings: proveWarnings } : {};
        // AUTH-8: a best-effort positive confirmation, kept separate from login_warnings above —
        // it is never a warning, and a miss (no name found) is silent, not an empty string here.
        const signedInAs = waited.map((w) => w.accountName).filter(Boolean);
        const named = signedInAs.length ? { signed_in_as: signedInAs } : {};
        return text(JSON.stringify(r.authenticated ? { ...signedIn, ...warned, ...named } : { status: "waiting", message: r.message }));
      }
      const failed = waited.some((w) => w.outcome === "launch_failed");
      return text(JSON.stringify({
        status: failed ? "failed" : "waiting",
        apps: waited.map((w) => ({ app: w.name, status: w.outcome === "captured" ? "signed_in" : w.outcome === "timeout" ? "waiting" : w.outcome === "launch_failed" ? "failed" : "closed" })),
        message: describeAuthWait(waited),
        next: failed ? "Fix the problem above; sign-in cannot start until it is resolved."
          : "Call authenticate again to keep waiting (raise wait_seconds if the user needs longer), or tell the user to finish signing in.",
      }));
    } catch (e) {
      return err(`Authentication failed: ${e.message}`);
    }
}

module.exports = { checkSignIns, authenticate };
