"use strict";
// Saving a fresh sign-in after it expired during a run.

const { SESSIONS_DIR } = require("./settings");
const { _hostOf, _onSite } = require("./sites");
const { _resolveGroup, _appKey } = require("./groups");
const { refreshAppState } = require("./saved_state");
const { _loadSessionForKey, _captureState, _persistSession, authCache } = require("./session_files");

// A person signed in again on a run's own page, mid-run (server/execute/sign_in_lost.js sign-in park): keep that app's fresh session so
// the next run starts signed in. Sliced to the one app, same as a sign-in window's save (refreshAppState).
async function saveReAuthState(workspace_id, groupId, appId, context, hostOwned, pages, authManager, logFn, bucket) {
  const group = _resolveGroup(workspace_id, groupId);
  const app = group && (group.apps || []).find((a) => a.id === appId);
  if (!app) return false;
  const key = _appKey(workspace_id, app, bucket);
  const hostsOf = (a) => [_hostOf(a.login_url), _hostOf(a.success_url)].filter(Boolean);
  const { stored } = await _loadSessionForKey(key, authManager, logFn);
  const state = refreshAppState(stored, await _captureState(context, hostOwned, pages), hostsOf(app),
    group.apps.filter((a) => a.id !== app.id).flatMap(hostsOf));
  await _persistSession(key, state, authManager, SESSIONS_DIR, logFn);
  return true;
}

async function captureReAuth(workspace_id, loginUrl, authManager, sessionsDir, logFn, opts = {}) {
  // authManager/sessionsDir are accepted (not used) to keep this function's call sites and
  // existing tests stable — they were only ever needed for the window-opening/session-persist
  // path this function no longer takes.
  const group = _resolveGroup(workspace_id, opts.groupId);
  if (group && group.apps && group.apps.length > 0) {
    // The exact address first; then any address of an app's website (a sign-in can sit on app-na2. of app.).
    const byHost = (host) => group.apps.find((a) => _hostOf(a.success_url || a.login_url) === host)
      || group.apps.find((a) => _onSite(a, host));
    let matchedBy = "failing-page-host";
    let app = byHost(_hostOf(loginUrl));
    if (!app && opts.fallbackUrl) {
      matchedBy = "manifest-fallback-host";
      app = byHost(_hostOf(opts.fallbackUrl));
    }
    if (!app) {
      // Neither the failing page's own host nor the manifest's fallback host matches any
      // app this group actually manages a saved session for. That means the redirect isn't
      // a tracked app's session dying — it's something else (most commonly a workflow's own
      // recorded login step failing on bad credentials against a site that was never
      // registered as a group app in the first place). Guessing group.apps[0] here used to
      // name a real, uninvolved app (e.g. "Render") in the user-facing error for a failure
      // that had nothing to do with it — worse than no guess. Report unresolved and let the
      // caller fall back to the plain step-failure message instead of fabricating a culprit.
      if (logFn) logFn("info", "reauth_app_unresolved", { workspace_id, loginUrl, fallbackUrl: opts.fallbackUrl || null });
      // `note` is for the person: name the site and where to fix it, without claiming a session died.
      const host = _hostOf(loginUrl);
      return {
        authPending: false, unresolved: true, loginUrl,
        note: `The page is at a sign-in screen on ${host || "a site"}, which has no sign-in set up in the ${group.name} group. ` +
          `If this workflow needs you signed in there, add it as an app in that group in Build Studio, then run again.`,
      };
    }
    if (logFn) logFn("info", "reauth_app_resolved", { workspace_id, appId: app.id, matchedBy });
    authCache.markExpired(_appKey(workspace_id, app, opts.bucket));
    return {
      authPending: false,
      loginUrl: app.login_url,
      // hasAuthDefinition: whether server/execute/run_skills.js should AUTO-retry this run (see its session_expired
      // handler) instead of only telling the person to call execute_skill again by hand — see
      // server/execute/run_skills.js's own comment on why that's safe now, but only for an app whose sign-in is
      // detected via a learned definition (P0: Application Authentication Recording), never the
      // generic ladder: the whole reason mid-run auto-login was deliberately left out before was
      // that generic detection wasn't confident enough to trust unattended.
      hasAuthDefinition: Boolean(app.auth_definition),
      appId: app.id,
      appName: app.name,
      // The sentence alone, for the auto-retry text that says what happens next in its own words.
      summary: `${app.name}'s saved sign-in expired mid-run.`,
      message: `${app.name}'s saved sign-in expired mid-run.`,
    };
  }
  return {
    authPending: false,
    loginUrl,
    message: `The saved sign-in for ${workspace_id} expired mid-run.`,
  };
}

module.exports = { captureReAuth, saveReAuthState };
