"use strict";

const sessions = require("./sign_in/browser_session");
const { RUN_VIEWPORT } = require("./page/page_geometry");
const { _rejectReasonForProtectedUrl, _loginEntryUrl, _successPrefix } = require("./browser/sites");
const { _resolveGroup } = require("./browser/groups");
const { mergeStorageStates, _withoutHosts, refreshAppState } = require("./browser/saved_state");
const {
  _loadGroupAppSession,
  _loadSessionForKey,
  _readValidationCache,
  _writeValidationCache,
  _readLanding,
  _writeLanding,
  _protectedUrlOf,
  AUTH_VALIDATION_TTL_MS,
} = require("./browser/session_files");
const {
  releaseCachedBrowser,
  teardownExecBrowser,
  gracefulShutdown,
  _buildExecContext,
  _sessionKey,
  _sessionResult,
} = require("./browser/contexts");
const { _probeInSession, _isAuthenticated, _signedOutBaseline } = require("./browser/signed_in");
const { _closedEndsWait, _checkHumanOverride, _humanOverrideFile, LOGIN_DONE_DIR } = require("./browser/login_watch");
const { _openInteractiveAuthWindow, _waitForInteractiveAuth } = require("./browser/login_window");
const {
  beginInteractiveAuth,
  awaitInteractiveAuth,
  awaitAuthPending,
  describeAuthWait,
  authAppStatus,
  _pendingAuth,
} = require("./browser/pending_auth");
const { getGroupAuthContext, getGroupAuthStatus } = require("./browser/group_auth");
const { captureReAuth, saveReAuthState } = require("./browser/reauth");

async function getCachedBrowser(workspace_id, authManager, opts = {}) {
  const headless = opts.headless !== false; // default true
  // A parked session of this key skips pre-flight entirely — it only proves the browser is still
  // alive, not that the logins are, which is a real staleness window kept short by the registry's
  // idle timeout (authentication is meant to be pre-flight-only).
  const hit = sessions.reuse(_sessionKey(workspace_id, opts, headless));
  if (hit) return { ..._sessionResult(hit.session, hit.id), cached: true };
  const result = await getAuthContext(workspace_id, authManager, {
    headless, logFn: opts.logFn, groupId: opts.groupId, runId: opts.runId, noPrompt: opts.noPrompt, minimized: opts.minimized,
    visitedAppIds: opts.visitedAppIds, bucket: opts.bucket, locale: opts.locale,
  });
  // authPending / refused mean no browser was handed out — nothing to lease.
  return { ...result, cached: false, leaseKey: result.leaseKey || null };
}

async function getAuthContext(workspace_id, authManager, opts = {}) {
  const headless = opts.headless !== false; // default true
  const logFn = opts.logFn;

  // Every pack Build Studio produces carries a `groups` block and every skill belongs to one (the
  // build refuses otherwise), so sign-in is always resolved per group app. A group with no apps is
  // valid — getGroupAuthContext runs it with no gate. There is no single-session fallback (AUTH-2):
  // a pack whose group can't be resolved was built before Workflow Groups or lost its group.
  const group = _resolveGroup(workspace_id, opts.groupId);
  if (!group) {
    if (logFn) logFn(`[auth] no sign-in group for ${workspace_id}${opts.groupId ? ` (group ${opts.groupId})` : ""}`);
    throw new Error(
      "This workflow's sign-in settings haven't reached this computer yet. " +
      "Ask the person who publishes your workflows to publish it again.");
  }
  // opts.appId: sign in to this one app of the group (the My applications page); the gate of a run never narrows.
  const only = opts.appId ? group.apps.filter((a) => a.id === opts.appId) : null;
  return getGroupAuthContext(workspace_id, only && only.length ? { ...group, apps: only } : group, authManager, {
    headless, logFn, runId: opts.runId, authOnly: opts.authOnly, noPrompt: opts.noPrompt, minimized: opts.minimized,
    visitedAppIds: opts.visitedAppIds, bucket: opts.bucket, force: opts.force, locale: opts.locale,
  });
}

module.exports = {
  _closedEndsWait,
  getCachedBrowser,
  releaseCachedBrowser,
  teardownExecBrowser,
  getAuthContext,
  getGroupAuthContext,
  getGroupAuthStatus,
  captureReAuth,
  saveReAuthState,
  beginInteractiveAuth,
  awaitInteractiveAuth,
  awaitAuthPending,
  describeAuthWait,
  authAppStatus,
  _pendingAuth,
  gracefulShutdown,
  mergeStorageStates,
  _withoutHosts,
  refreshAppState,
  _rejectReasonForProtectedUrl,
  _loginEntryUrl,
  _successPrefix,
  _probeInSession,
  _isAuthenticated,
  _signedOutBaseline,
  _resolveGroup,
  _loadGroupAppSession,
  _loadSessionForKey,
  _readValidationCache,
  _writeValidationCache,
  _readLanding,
  _writeLanding,
  _protectedUrlOf,
  _buildExecContext,
  RUN_VIEWPORT,
  _sessionKey,
  _openInteractiveAuthWindow,
  _waitForInteractiveAuth,
  AUTH_VALIDATION_TTL_MS,
  _checkHumanOverride,
  _humanOverrideFile,
  LOGIN_DONE_DIR,
};
