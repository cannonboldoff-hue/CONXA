"use strict";
// The background wait for a person to sign in, after which the same run is asked for again.

const { awaitAuthPending, describeAuthWait, authAppStatus } = require("../browser");
const runRegistry = require("../runs/run_registry");
const { AUTH_DETACH_MAX_WAIT_MS } = require("./settings");
const { log } = require("./logger");
const { _handleTool } = require("./reenter");

// ─── Detached sign-in wait ────────────────────────────────────────────────────
// A run that needs a human to sign in does not hold its execute_skill call open: it returns at once
// (so no MCP client ever sees a hung request or a timeout mid-MFA), and this task waits for the
// sign-in tabs in the background, then re-issues the SAME request. That second call finds the warm,
// already-signed-in browser session the login parked (browser/login_window.js) — same Chromium, same context —
// and executes exactly like any run, so nothing about execution changes; only who waits does.
function _joinNames(names) {
  if (names.length <= 1) return names[0] || "the application";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
function _awaitingAuthMessage(names, runId, alreadyOpen) {
  const who = _joinNames(names);
  return (alreadyOpen
      ? `Waiting for authentication to complete in the browser — finish signing in to ${who}.`
      : `Authentication required — please sign in to ${who} in the browser window that just opened.`) +
    ` Each sign-in tab closes by itself once you are signed in, and the workflow then starts on its own — do not run it again.` +
    ` Check progress with get_execution_status (run_id: ${runId}, wait_seconds: 120).`;
}
// The group apps these skills visit; undefined (every app) as soon as one of them does not say.
const _visitedApps = (entries) => {
  const lists = entries.map((e) => e && e.manifest && e.manifest.visited_apps);
  return lists.length && lists.every(Array.isArray) ? [...new Set(lists.flat())] : undefined;
};
const _appRefs = (apps) => (apps || []).filter((a) => a && a.id).map((a) => ({ id: a.id, name: a.name }));
const _newRunId = () => `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

// -> { runId, names, joined }. `joined` when an identical request was already waiting: the caller
// is pointed at that run instead of queueing a duplicate that would fire twice on sign-in.
function _detachUntilSignedIn({ runId, toolName, args, skill, workspaceId, auth }) {
  const apps = Array.isArray(auth.apps)
    ? auth.apps.map((a) => ({ id: a.id, name: a.name, key: a.key }))
    : [{ id: auth.key, name: workspaceId, key: auth.key }];
  const names = apps.map((a) => a.name);
  const fingerprint = JSON.stringify(args, (k, v) => (k.startsWith("_") ? undefined : v));
  const dup = runRegistry.findAwaiting(fingerprint);
  if (dup) return { runId: dup.run_id, names: dup.apps.map((a) => a.app), joined: true };

  let wake;
  const woken = new Promise((resolve) => { wake = resolve; });
  runRegistry.beginAwaitingAuth({ run_id: runId, skill, workspace_id: workspaceId, apps, statusOf: authAppStatus, fingerprint, wake });
  log("info", "auth_detached", { run_id: runId, skill, apps: names });
  (async () => {
    try {
      // Stop wakes `woken`, so a cancelled run ends at once instead of when the sign-in tab times out.
      const waited = await Promise.race([awaitAuthPending(auth, { timeoutMs: AUTH_DETACH_MAX_WAIT_MS }), woken]);
      if (runRegistry.isAuthCancelled(runId)) {
        runRegistry.recordResult(runId, { skill, status: "cancelled", summary: "Cancelled while waiting for sign-in." });
      } else if (!waited.every((w) => w.outcome === "captured")) {
        // describeAuthWait names the app(s) and how to get a fresh sign-in tab.
        // Sign-ins are looked at before step 1: unless this call carries on an earlier one, no step has run.
        runRegistry.recordResult(runId, { skill, status: "failed",
          summary: `Authentication failed or was cancelled. ${describeAuthWait(waited)}`,
          sign_in: { apps: names.map((name) => ({ name })),
            ...(!args.resume_from && !args._mid_run_reauth ? { not_started: true } : {}) } });
      } else {
        log("info", "auth_resumed", { run_id: runId, skill });
        await _handleTool(toolName, { ...args, _run_id: runId, _after_auth: true }); // records its own result
      }
    } catch (e) {
      runRegistry.recordResult(runId, { skill, status: "failed", summary: `The workflow could not start: ${e.message}` });
    } finally {
      runRegistry.endAwaitingAuth(runId);
    }
  })();
  return { runId, names, joined: false };
}

module.exports = { _joinNames, _awaitingAuthMessage, _visitedApps, _appRefs, _newRunId, _detachUntilSignedIn };
