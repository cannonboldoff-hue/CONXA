"use strict";
// A group's sign-in: its context and each app's status.

const hostBrowser = require("../host_browser");
const sessions = require("../sign_in/browser_session");
const sessionBucket = require("../sign_in/session_bucket");
const { SESSIONS_DIR } = require("./settings");
const { _hostOf, _loginEntryUrl } = require("./sites");
const { _appKey } = require("./groups");
const { mergeStorageStates, _vouched, _withoutHosts } = require("./saved_state");
const {
  _loadGroupAppSession,
  authCache,
  _readValidationCache,
  _mtimeOrZero,
  _protectedUrlOf,
  _writeValidationCache,
} = require("./session_files");
const { _sessionKey, _sessionResult, _openSessionResult, _openSession } = require("./contexts");
const { _probeInSession } = require("./signed_in");
const { beginInteractiveAuth } = require("./pending_auth");

/** Group-aware auth resolution. A group is the unit of sign-in: a workflow in it runs only when
 * EVERY app in the group is authenticated — there is no per-skill subset (the manifest's old
 * `required_apps` was removed; a caller's stray `opts.requiredAppIds` is ignored). The merged
 * context is seeded from every app's stored session, so a workflow that moves between apps
 * mid-run arrives signed in to each.
 *
 * Cost model: every app pays a live network validation (one shared headless browser for the
 * whole batch) unless its session validated within CONXA_AUTH_VALIDATION_TTL_MS (default 10 min, see
 * _readValidationCache), which skips that app's check.
 *
 * Any missing/expired app opens its own login window — ALL of them at once, not one at a time,
 * so a run with N broken apps costs the user one interruption instead of N. Each app is keyed
 * `${workspace_id}__${app.id}` in _pendingAuth, so the parallel opens never collide. */
async function getGroupAuthContext(workspace_id, group, authManager, opts = {}) {
  const headless = opts.headless !== false;
  const logFn = opts.logFn;
  const key = _sessionKey(workspace_id, opts, headless);
  const bucket = sessionBucket.bucketOf(opts.bucket);

  // opts.authOnly: the `authenticate` tool only wants to know whether sign-in is complete (opening
  // login tabs for whatever is missing) — never a run context, so every site that would build
  // one returns { authenticated: true } instead.
  if (opts.authOnly && group.apps.length === 0) return { authenticated: true };
  if (group.apps.length === 0) {
    return _openSessionResult(key, undefined, headless, opts, { protectedUrl: "", sessionSource: "group-no-apps" });
  }

  // Load every app's stored session first (no browser), then decide who pays a
  // live network check (see the TTL-cache helpers in sign_in/auth_cache.js).
  const _groupAuthT0 = Date.now();
  if (logFn) logFn("info", "test_phase", { phase: `group_auth_validate_start:${group.apps.map((a) => a.name).join(",")}`, ms: 0 });
  const loaded = await Promise.all(group.apps.map((app) => _loadGroupAppSession(workspace_id, app, authManager, logFn, bucket)));
  const results = [];
  const batch = [];
  // Every run, watched or scheduled, checks and asks for only the apps its workflow visits (owner, 2026-12-10: a
  // euro-rate run opened Google and GitHub sign-ins it never needed). Missing apps open one tab each, all at once.
  // A pack that does not list its visited apps falls back to the whole group.
  // A person pressing Sign in on My applications (opts.force) named this app: the workflow's visited list never hides it.
  const needed = (app) => opts.force || !Array.isArray(opts.visitedAppIds) || opts.visitedAppIds.includes(app.id);
  group.apps.forEach((app, i) => {
    const { stored, sessionPath } = loaded[i];
    // An app this workflow never visits is not checked and never asked for; its saved session still comes along.
    if (!needed(app)) {
      if (stored) results.push({ app, stored, sessionPath, valid: true });
      return;
    }
    if (!stored) {
      results.push({ app, stored: null, valid: false });
      return;
    }
    // A person who pressed Sign in on My applications gets the window even when the saved sign-in still works,
    // and it starts signed out (the old cookies stay on disk until the new sign-in replaces them).
    // Only this app's own cookies are dropped: Google and every other app stay in the seed, so "Sign in with
    // Google" is one click. shortcut: an app whose sign-in cookies sit on a host that is neither its login nor
    // its success host may open still signed in; the judge then sees signed in and saves, which does no harm.
    if (opts.force) {
      results.push({ app, stored: _withoutHosts(stored, [_hostOf(app.login_url), _hostOf(app.success_url)]), valid: false });
      return;
    }
    const key = _appKey(workspace_id, app, bucket);
    // A run already met this app's login wall since the session was saved: no probe can overrule
    // that, so ask the person to sign in again (the window keeps the old cookies as its start).
    if (authCache.isMarkedExpired(key)) {
      results.push({ app, stored, sessionPath, valid: false });
      return;
    }
    // A cookieless saved session never skips the live check: before AUTH-21 Execute saved sign-ins
    // with 0 cookies yet stamped them valid, and the run then met a signed-out site mid-flow.
    const hasCookies = Array.isArray(stored.cookies) && stored.cookies.length > 0;
    if (hasCookies && sessionPath && _readValidationCache(key, sessionPath)) {
      results.push({ app, stored, sessionPath, valid: true, fromCache: true });
      return;
    }
    // navUrl is always login_url — detection re-probes the sign-in address itself (see
    // _isAuthenticated/_signedOutBaseline). app: what login_signals.js::classifySession reads —
    // the learned auth definition (P0: Application Authentication Recording), if any, which then
    // decides alone, and success_url, which counts as proof when the landing page matches it.
    batch.push({
      key, stored, navUrl: app.login_url, sessionPath, label: app.name,
      app: { success_url: app.success_url, auth_definition: app.auth_definition, person_confirmed: _vouched(app, stored) },
    });
    results.push({ app, stored, sessionPath, valid: null, _batchIndex: batch.length - 1 });
  });
  // The `authenticate` tool with nothing to probe and nothing missing: report success without
  // building any browser at all.
  const missingStored = results.some((r) => r.valid === false);
  if (opts.authOnly && batch.length === 0 && !missingStored) return { authenticated: true };

  // ONE Chromium for the whole session (see browser_session.js). Every stored session is seeded
  // into it; an app that still needs a live check is probed in a throwaway tab of it; an
  // app that is missing or expired gets a sign-in tab in it. So the browser a login lands in is the
  // browser the workflow runs in — nothing is re-seeded from disk and nothing is re-validated.
  // Newest session file first: mergeStorageStates keeps the FIRST cookie per name|domain|path, so a
  // stale sibling's copy of a shared cookie (an SSO identity provider's) must not beat a fresh login.
  const seed = mergeStorageStates(results.filter((r) => r.stored)
    .sort((a, b) => _mtimeOrZero(b.sessionPath) - _mtimeOrZero(a.sessionPath))
    .map((r) => r.stored));
  let opened;
  try {
    opened = await _openSession(key, seed, headless, opts);
  } catch (e) {
    // Chromium itself won't start (missing / mid-install). If an app needed the browser for
    // a check or a sign-in, report it the way a failed login-window launch always was — a
    // `launch_failed` sign-in result callers surface at once instead of waiting on a window that
    // never opened. With nothing to check it is a plain run-context failure: propagate.
    const needy = results.filter((r) => !r.valid);
    if (needy.length === 0) throw e;
    return {
      authPending: true,
      loginUrl: needy[0].app.login_url,
      message: e.message,
      apps: needy.map((r) => ({
        id: r.app.id, name: r.app.name, loginUrl: r.app.login_url,
        authPending: true, key: _appKey(workspace_id, r.app, bucket), reason: "launch_failed", launchFailed: true, message: e.message,
      })),
    };
  }
  if (opened.refused) return opened;
  const { session, id } = opened;
  const protectedUrlOf = () => {
    const app = group.apps[0];
    return app ? _protectedUrlOf(app, _appKey(workspace_id, app, bucket)) : "";
  };
  // A warm session of this key that another call parked in the meantime already passed pre-flight.
  if (opened.reused && !opts.force) return _sessionResult(session, id, { sessionSource: "group" });

  try {
    if (batch.length > 0) {
      const outcomes = await _probeInSession(session, batch);
      for (const r of results) {
        if (r.valid !== null) continue;
        const entry = batch[r._batchIndex];
        r.valid = outcomes.get(entry.key);
        if (r.valid && entry.sessionPath) _writeValidationCache(entry.key, entry.sessionPath);
        delete r._batchIndex;
      }
    }
    const validatedCount = results.filter((r) => r.valid).length;
    if (logFn) logFn("info", "test_phase", {
      phase: `group_auth_validate_done:${validatedCount}/${results.length}_valid`,
      ms: Date.now() - _groupAuthT0,
      network_checked: batch.length,
      ttl_cached: results.filter((r) => r.fromCache).length,
    });
    const missingRequired = results.filter((r) => !r.valid);

    if (missingRequired.length === 0) {
      if (opts.authOnly) {
        // Nothing to run — park the warm, signed-in browser for the next call (an Execute view is
        // released outright: it belongs to that one run).
        sessions.release(id, { closeNow: Boolean(session.hostOwned) });
        return { authenticated: true };
      }
      return _sessionResult(session, id, { protectedUrl: protectedUrlOf(), sessionSource: "group" });
    }

    const names = missingRequired.map((r) => r.app.name);
    const plural = missingRequired.length === 1;
    const message =
      `This workflow belongs to the ${group.name} group and requires authentication to ` +
      `${group.apps.length} application${group.apps.length === 1 ? "" : "s"}. Sign in to ` +
      `${names.join(", ")} in the window${plural ? "" : "s"} that just opened, then run the skill again.`;
    const alreadyOpenMessage =
      `Sign-in for ${names.join(", ")} is already waiting in ${plural ? "an open window" : "open windows"} ` +
      `— finish signing in there, then run the skill again.`;

    // An unattended (scheduled) run has nobody to sign in: opening a login window on a machine no one
    // is sitting at only strands it. Report which app needs a person instead, and close the session.
    if (opts.noPrompt) {
      sessions.release(id, { closeNow: true });
      return {
        authPending: false,
        expiredApps: names,
        // The scheduler knows a run that is waiting by "a scheduled run has nobody to sign in".
        message: `${names.join(", ")} ${plural ? "is" : "are"} not signed in, and a scheduled run has nobody to sign in, so nothing was run. ` +
          `Sign in from My applications on this computer and it will start.`,
      };
    }

    // A headless browser cannot show a login page, so an unattended run that needs a human still
    // opens its own visible window (the one case that costs a second Chromium) and this session —
    // useless once the login lands somewhere else — is closed rather than kept warm.
    const inSession = !headless;
    if (!inSession) sessions.release(id, { closeNow: true });

    // While sign-in is pending the session stays leased (it holds the login tabs). The last app to
    // settle parks it warm — the caller's next getCachedBrowser reuses it, already signed in — or
    // closes it if anything went wrong or a login ended up in someone else's window.
    const hold = { remaining: missingRequired.length, clean: true };
    const settleOne = () => {
      if (--hold.remaining > 0 || !inSession) return;
      // Nothing runs after a sign-in-only call, so a host panel's view goes with it instead of staying open and blank.
      const panelDone = opts.authOnly && Boolean(session.hostOwned);
      sessions.release(id, { closeNow: !hold.clean || panelDone });
      if (panelDone) void hostBrowser.closeRun({ runId: session.hostRunId });
    };
    const hostsOf = (a) => [_hostOf(a.login_url), _hostOf(a.success_url)].filter(Boolean);
    const pendings = await Promise.all(missingRequired.map((r) =>
      beginInteractiveAuth(_appKey(workspace_id, r.app, bucket), _loginEntryUrl(r.app), {
        label: r.app.name,
        storedState: r.stored,
        protectedUrl: _protectedUrlOf(r.app, _appKey(workspace_id, r.app, bucket)),
        authManager,
        sessionsDir: SESSIONS_DIR,
        logFn,
        runId: opts.runId,
        authDefinition: r.app.auth_definition,
        ...(inSession ? {
          session,
          hosts: hostsOf(r.app),
          claimedElsewhere: group.apps.filter((a) => a.id !== r.app.id).flatMap(hostsOf),
          onSettled: (h) => { if (h.outcome !== "captured") hold.clean = false; settleOne(); },
        } : {}),
      })
    ));
    if (inSession) {
      // Apps whose login is not ours to settle (already open in another session's window, or it
      // never launched) count down here instead; the session is then not worth keeping.
      for (const p of pendings) {
        if (p.reason === "already_open" || p.reason === "launch_failed" || !p.authPending) { hold.clean = false; settleOne(); }
      }
    }
    const allPending = pendings.every((p) => p.authPending);
    // A real launch failure (chromium missing/mid-install, etc.) on any one app must win
    // over the generic "windows just opened" message — it's the actionable diagnosis.
    const failed = pendings.find((p) => p.launchFailed);
    return {
      authPending: allPending,
      loginUrl: pendings[0] && pendings[0].loginUrl,
      message: failed ? failed.message
        : (allPending ? (pendings.every((p) => p.reason === "already_open") ? alreadyOpenMessage : message)
          : pendings.find((p) => !p.authPending)?.message),
      apps: missingRequired.map((r, i) => ({ id: r.app.id, name: r.app.name, loginUrl: r.app.login_url, ...pendings[i] })),
    };
  } catch (e) {
    sessions.release(id, { closeNow: true });
    throw e;
  }
}

/** Where each app of a group stands on this computer. Without `opts.live` it reads the saved sign-ins only (no browser,
 * no page visited): "signed_in" then means a sign-in is saved and no run has met that app's login wall since.
 * With `opts.live` each saved sign-in is also tried on the real site in one headless browser, one throwaway tab per
 * app, with the same rule a run uses: only a positive answer is "signed_in"; anything else is "unconfirmed" (the site
 * said signed out, or could not be reached: this cannot tell which, so nothing is marked expired from it).
 * `opts.appId` narrows the answer to one app. */
async function getGroupAuthStatus(workspace_id, group, authManager, opts = {}) {
  const bucket = sessionBucket.bucketOf(opts.bucket);
  const apps = opts.appId ? group.apps.filter((a) => a.id === opts.appId) : group.apps;
  const rows = await Promise.all(apps.map(async (app) => {
    const { stored, sessionPath } = await _loadGroupAppSession(workspace_id, app, authManager, opts.logFn, bucket);
    const key = _appKey(workspace_id, app, bucket);
    const hasCookies = Boolean(stored) && Array.isArray(stored.cookies) && stored.cookies.length > 0;
    const state = !stored ? "missing" : (!hasCookies || authCache.isMarkedExpired(key)) ? "expired" : "signed_in";
    return { id: app.id, app: app.name, state, key, stored, sessionPath, def: app };
  }));
  const toProbe = opts.live ? rows.filter((r) => r.state === "signed_in") : [];
  if (toProbe.length) {
    try {
      // A key of its own (visitedAppIds), so no run ever picks this browser up.
      const popts = { headless: true, logFn: opts.logFn, groupId: group.id, bucket: opts.bucket, visitedAppIds: ["__status__"] };
      const seed = mergeStorageStates(toProbe.map((r) => r.stored));
      const opened = await _openSession(_sessionKey(workspace_id, popts, true), seed, true, popts);
      if (!opened.refused) {
        try {
          const outcomes = await _probeInSession(opened.session, toProbe.map((r) => ({
            key: r.key, navUrl: r.def.login_url, label: r.app,
            app: { success_url: r.def.success_url, auth_definition: r.def.auth_definition, person_confirmed: _vouched(r.def, r.stored) },
          })));
          for (const r of toProbe) {
            if (outcomes.get(r.key)) { if (r.sessionPath) _writeValidationCache(r.key, r.sessionPath); } else r.state = "unconfirmed";
          }
        } finally {
          sessions.release(opened.id, { closeNow: true });
        }
      }
    } catch (e) {
      if (opts.logFn) opts.logFn("warn", "check_sign_ins_live_failed", { error: e && e.message });
    }
  }
  return rows.map(({ id, app, state }) => ({ id, app, state }));
}

module.exports = { getGroupAuthContext, getGroupAuthStatus };
