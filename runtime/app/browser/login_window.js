"use strict";
// The interactive sign-in window and the waits on it.

const { chromium } = require("../host_bridge").hostRequire("playwright");
const hostBrowser = require("../host_browser");
const loginDecisionLog = require("../sign_in/login_decision_log");
const { RUN_VIEWPORT } = require("../page/page_geometry");
const { LOGIN_WAIT_MS, LOGIN_CLOSE_GRACE_MS } = require("./settings");
const { _rejectReasonForProtectedUrl, _isBlankUrl } = require("./sites");
const { refreshAppState } = require("./saved_state");
const { _captureState } = require("./session_files");
const { STEALTH_CONTEXT_OPTIONS, _maskAutomation, _newSessionPage, _closeSessionPage } = require("./contexts");
const { _snapshotLoginEntry, _judgeVerdict, _proveSession, _probeAccountName, _probeAuthDefinitionVerdict } = require("./signed_in");
const { _loginDecider, _waitForTicketsCalm, _loginTimers, _closedEndsWait } = require("./login_watch");

// Launch the headed login window and navigate to targetUrl. Kept separate from
// _waitForInteractiveAuth() so beginInteractiveAuth() can await just this fast part —
// a chromium.launch()/goto() failure surfaces to the caller immediately instead of
// being swallowed by a detached background task (see beginInteractiveAuth).
async function _openInteractiveAuthWindow(workspace_id, targetUrl, opts = {}) {
  const { storedState, runId, logFn, label, session } = opts;
  // In-session (the normal case): a sign-in is just another tab of the session's own context, so
  // the cookies it earns are already where the workflow will run. One trade-off, the same one the
  // host branch below documents: the context was built for the RUN, so it does not carry
  // STEALTH_CONTEXT_OPTIONS (a fixed UA/timezone would change the environment the run
  // reports against its recording). A visible Chromium's own UA is not a headless tell, and
  // _maskAutomation still applies per page.
  if (session) {
    const tab = await _newSessionPage(session, { label, focus: true, loginKey: workspace_id });
    try {
      await _maskAutomation(tab.page);
      await tab.page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    } catch (e) {
      await _closeSessionPage(session, tab);
      throw e;
    }
    return { session, loginPage: tab.page, hostTabId: tab.hostTabId };
  }
  // EXEC-41 Stage 2: a login window is just another headed browser, so it gets the exact
  // same host branch as a skill run's own context (see _buildExecContext) — Execute's panel,
  // not a separate OS window, when Execute is the client. One real, accepted trade-off: the
  // launch path below applies STEALTH_CONTEXT_OPTIONS (a desktop-Chrome UA, viewport,
  // timezone) via browser.newContext(), which the host branch cannot do — Electron's CDP
  // target has no Target.createBrowserContext (Stage-0 spike), so this reuses Execute's own
  // single context as-is. A bot-protection screen that specifically distrusts Electron's own
  // UA string may reject a host-owned login page more often than the launched one; this is
  // caught the same way any login failure is — the retry in beginInteractiveAuth, and a
  // connect failure here falling straight through to the launch path below.
  if (runId && hostBrowser.endpoint()) {
    try {
      const { browser: loginBrowser, context: loginCtx, page: loginPage, hostTabId } =
        await hostBrowser.acquire({ runId, storageState: storedState, label, focus: true, loginKey: workspace_id, viewport: { ...RUN_VIEWPORT, fit: "width" } });
      await _maskAutomation(loginPage);
      await loginPage.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      return { loginBrowser, loginCtx, loginPage, hostOwned: true, hostRunId: runId, hostTabId };
    } catch (e) {
      if (logFn) logFn("warn", "host_browser_fallback", { run_id: runId, phase: "login", error: e.message });
    }
  }
  const loginBrowser = await chromium.launch({
    headless: false,
    args: ["--disable-blink-features=AutomationControlled"],
  });
  const loginCtx = await loginBrowser.newContext({
    ...STEALTH_CONTEXT_OPTIONS,
    acceptDownloads: true,
    // Seed with the last known session (even if expired) so a partially-stale session
    // (e.g. one cookie refreshed, others still good) can skip straight past steps the
    // site would otherwise re-prompt for, instead of forcing a full fresh login.
    ...(storedState ? { storageState: storedState } : {}),
  });
  const loginPage = await loginCtx.newPage();
  // Mask Playwright detection at the JS level — prevents "browser not secure" errors
  await _maskAutomation(loginPage);
  await loginPage.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  return { loginBrowser, loginCtx, loginPage };
}

// Wait for the user to finish signing in (or close the window) and return the
// captured session. Runs in the background — see beginInteractiveAuth.
async function _waitForInteractiveAuth(workspace_id, opened, opts = {}) {
  if (opened.session) return _waitForSessionLogin(workspace_id, opened, opts);
  const { waitMs = LOGIN_WAIT_MS, entryUrl = "", logFn, beforeSnapshot = null, ticketBaseline = null } = opts;
  const { loginBrowser, loginCtx, loginPage, hostOwned, hostRunId, hostTabId } = opened;
  let lastUrl = "";
  let lastState = null;
  let proveOk = true;
  let accountName = "";
  let _autoCloseScheduled = false;
  let _finalizing = false; // guards two overlapping _captureIfAuthenticated runs (interval + framenavigated)

  // Shared close point for both the auto-close-on-success timer below and the final
  // fallback close — mirrors teardownExecBrowser's reasoning exactly: loginBrowser.close()
  // on a CDP connection only ever disconnects (never kills Execute's browser process), but
  // a host-owned login still needs Execute told to actually destroy the view, or it leaks
  // until Execute's own idle cleanup reclaims it.
  const _closeLoginBrowser = async () => {
    try { if (loginBrowser.isConnected()) await loginBrowser.close(); } catch (_) {}
    if (hostOwned && hostRunId) await hostBrowser.release({ runId: hostRunId, tabId: hostTabId });
  };

  let decisionReason = null; // AUTH-7: which ladder rung (or human_override) decided a capture
  const _waitStartMs = Date.now();

  const _liveTabPages = () => {
    try { return loginCtx.pages().filter((p) => { try { return !p.isClosed(); } catch (_) { return false; } }); }
    catch (_) { return [loginPage]; }
  };
  // This login's context is dedicated to it alone (never shared with a sibling app's login — see
  // _waitForSessionLogin's comment on why that distinction matters). If the "before" snapshot never
  // resolved, the judge stays null and the backup-agreement rule decides instead.
  const decide = _loginDecider({
    key: workspace_id, beforeSnapshot, ticketBaseline, context: loginCtx, ownPages: _liveTabPages,
    askJudge: () => _snapshotLoginEntry({ hostOwned, context: loginCtx, hostRunId }, entryUrl)
      .then((after) => _judgeVerdict({ hostOwned, browser: loginBrowser }, entryUrl, beforeSnapshot, after)),
  });

  // Runs the multi-signal ladder (see login_signals.js) across every open tab of this login
  // context, then Timekeeper + capture + Prover once it says save. Gated by _finalizing so the
  // periodic interval and the framenavigated-driven calls below can never overlap each other —
  // signal gathering is real async work now (DOM probes), not the instant boolean check this
  // replaces, so overlap would otherwise be easy to hit. On first successful capture, schedule
  // auto-close after 1.5 s so the user does not need to close the window manually; if they close
  // it first, `disconnected` resolves the outer promise and the already-captured state is used.
  const _captureIfAuthenticated = async () => {
    if (_autoCloseScheduled || _finalizing || lastState) return;
    _finalizing = true;
    try {
      const reason = await decide();
      if (!reason) return;
      decisionReason = reason;

      const landedPage = () => {
        const live = _liveTabPages();
        return live[live.length - 1] || loginPage;
      };
      await _waitForTicketsCalm(loginCtx, landedPage);
      const landed = landedPage();
      try { if (landed) lastUrl = landed.url(); } catch (_) {}
      try { lastState = await _captureState(loginCtx, hostOwned, [loginPage]); } catch (e) {
        if (logFn) logFn("warn", "login_capture_failed", { key: workspace_id, error: e.message });
        return;
      }
      if (lastState) {
        proveOk = await _proveSession(entryUrl,
          { hostOwned, context: loginCtx, hostRunId, browser: loginBrowser, state: lastState });
        if (logFn && !proveOk) logFn("warn", "login_prove_failed", { key: workspace_id });
        accountName = await _probeAccountName(landed);
        _autoCloseScheduled = true;
        setTimeout(() => { _closeLoginBrowser().catch(() => {}); }, 1500);
      }
    } finally {
      _finalizing = false;
    }
  };

  const rememberPage = async (page) => {
    if (!page) return;
    try {
      if (page.isClosed()) return;
      const url = page.url();
      if (!_isBlankUrl(url)) lastUrl = url;
    } catch (_) {}
  };

  const attachPage = (page) => {
    rememberPage(page).catch(() => {});
    page.on("framenavigated", (frame) => {
      try {
        if (!frame.parentFrame()) {
          rememberPage(page)
            .then(() => _captureIfAuthenticated())
            .catch(() => {});
        }
      } catch (_) {}
    });
    // Capture right before the page closes — covers the case where the user closes
    // the browser immediately after landing on the authenticated page, before the
    // next framenavigated capture has a chance to run.
    page.on("close", () => { _captureIfAuthenticated().catch(() => {}); });
  };

  loginCtx.on("page", attachPage);
  attachPage(loginPage);

  // Wait for the user to close all browser windows (event-driven).
  // Also run a periodic re-capture every 1.5 s for apps that write session tokens
  // into localStorage/sessionStorage via client JS after the page has loaded —
  // framenavigated fires before that JS runs, so the one-shot capture misses them.
  // Bounded: a host-owned login shares a CDP connection with Execute's whole process, so
  // "disconnected" never fires when the person just walks away from the panel — without a
  // deadline that login stays pending forever and _pendingAuth turns every later run into
  // "a login window is already open".
  let timedOut = false;
  await new Promise((resolve) => {
    const stop = _loginTimers({
      key: workspace_id, logFn, waitMs,
      onTick: () => {
        _captureIfAuthenticated().catch(() => {});
        // A host-owned login shares Execute's CDP connection, so closing just this tab never fires
        // "disconnected" — notice it here instead of waiting out the 10-minute deadline.
        // ponytail: gives up if the user closes the ORIGINAL page after signing in via an OAuth
        // popup; beginInteractiveAuth's one-shot reopen covers that.
        if (hostOwned && loginPage.isClosed()) { stop(); resolve(); }
      },
      onTimeout: () => { timedOut = true; stop(); resolve(); },
    });
    loginBrowser.on("disconnected", () => { stop(); resolve(); });
  });

  // Last-resort fallback: try once more in case context is still accessible.
  if (lastState === null) {
    try { lastState = await _captureState(loginCtx, hostOwned, [loginPage]); } catch (_) {}
  }

  await _closeLoginBrowser();
  const _waitedMs = Date.now() - _waitStartMs;

  if (timedOut && !lastState) {
    loginDecisionLog.record(workspace_id, "timeout", _waitedMs);
    throw Object.assign(
      new Error(`The login window for ${workspace_id} timed out before sign-in finished. Run the skill again to get a new one.`),
      { loginTimedOut: true },
    );
  }

  const rejectReason = _rejectReasonForProtectedUrl(lastUrl);
  if (rejectReason) { loginDecisionLog.record(workspace_id, "rejected_url", _waitedMs); throw new Error(rejectReason); }
  if (!lastState) {
    loginDecisionLog.record(workspace_id, "abandoned", _waitedMs);
    throw new Error(`Authentication session was not captured for ${workspace_id}. Please try again.`);
  }
  loginDecisionLog.record(workspace_id, decisionReason, _waitedMs);
  return { state: lastState, protectedUrl: lastUrl, proveOk, accountName };
}

// _waitForInteractiveAuth for a sign-in TAB inside a session (see _openInteractiveAuthWindow).
// Detection is a poll over EVERY page of the shared context rather than events on one window: it
// is what makes "finished in a different tab", an OAuth popup, a multi-hop SSO redirect and a login
// page that closes itself all look the same — the judge re-probes entryUrl itself (in a throwaway
// tab, see _snapshotLoginEntry) rather than looking for a page that "arrived" somewhere specific.
// Only the login tab and pages it opened (page.opener() chain) are closed afterwards; another
// app's concurrent login tab, and tabs the user opened themselves, are never touched.
// Resolves { state, protectedUrl } — `state` is already sliced to this app (refreshAppState).
async function _waitForSessionLogin(key, opened, opts = {}) {
  const { session, loginPage, hostTabId } = opened;
  const {
    waitMs = LOGIN_WAIT_MS, storedState, hosts = [], claimedElsewhere = null, entryUrl = "", logFn,
    beforeSnapshot = null, ticketBaseline = null, authDefinition = null,
  } = opts;
  const ctx = session.context;

  const mine = new Set([loginPage]);
  const adopt = async (page) => {
    try { const from = await page.opener(); if (from && mine.has(from)) mine.add(page); } catch (_) {}
  };
  ctx.on("page", adopt);

  const isClosed = (p) => { try { return p.isClosed(); } catch (_) { return true; } };
  // Only the login tab and pages it opened — see _sampleLookouts's own comment on why the
  // password-box/pause-sign/ticket signals must never read the shared context's OTHER pages: a
  // sibling app's login sharing this same launched context (multiple apps missing at once) would
  // otherwise get credited for this app's own arrival. A sign-in finished in some OTHER tab (one
  // the user opened themselves, not one of `mine`) is still caught — not by scanning for it here,
  // but because the judge re-probes entryUrl itself in its own throwaway tab of the shared context
  // (_snapshotLoginEntry), which doesn't care which tab the user actually used.
  const myLivePages = () => [...mine].filter((p) => !isClosed(p));

  const decide = _loginDecider({
    key, beforeSnapshot, ticketBaseline, authDefinition, context: ctx, ownPages: myLivePages,
    askJudge: () => (authDefinition
      ? _probeAuthDefinitionVerdict(session, authDefinition).then((r) => (r.verdict === "no" ? "no" : r.verdict === "yes" ? "yes" : null))
      : _snapshotLoginEntry(session, entryUrl).then((after) => _judgeVerdict(session, entryUrl, beforeSnapshot, after))),
  });

  let outcome = null;
  let decisionReason = null; // AUTH-7: which ladder rung (or human_override) decided a "reached" outcome
  const _waitStartMs = Date.now();
  await new Promise((resolve) => {
    let closedAt = 0;
    let ticking = false;
    const finish = (o) => {
      if (outcome) return;
      outcome = o;
      stop();
      try { session.browser.off("disconnected", onGone); } catch (_) {}
      resolve();
    };
    const onGone = () => finish("gone");
    const stop = _loginTimers({
      key, logFn, waitMs,
      onTimeout: () => finish("timeout"),
      onTick: () => {
        if (outcome || ticking) return; // signal gathering is real async work — never overlap two ticks
        ticking = true;
        (async () => {
          decisionReason = await decide();
          if (decisionReason) return finish("reached");
          // With a learned auth definition a closed tab never ends the wait early — only a "yes" or
          // the timeout. Otherwise: the login tab is closed and nothing else got there — but a page
          // that closes itself right after a redirect can beat the poll, so give a success elsewhere
          // a moment to show up.
          // The decide() above already ran once more this tick, so a sign-in that landed counts.
          if (_closedEndsWait({ authDefinition, hostOwned: session.hostOwned }) && isClosed(loginPage)) {
            if (!closedAt) closedAt = Date.now();
            else if (Date.now() - closedAt >= LOGIN_CLOSE_GRACE_MS) finish("closed");
          }
        })().catch(() => {}).finally(() => { ticking = false; });
      },
    });
    // A launched session's window/browser being closed; an Execute view closing is caught by the
    // login tab's own isClosed() above (the CDP connection is Execute's whole process).
    try { session.browser.on("disconnected", onGone); } catch (_) {}
  });
  loginDecisionLog.record(key, outcome === "reached" ? decisionReason : outcome, Date.now() - _waitStartMs);

  let state = null;
  let landedUrl = "";
  let proveOk = true;
  let accountName = "";
  if (outcome === "reached") {
    // The timekeeper's representative page: the most recently active page owned by this login
    // (never a sibling app's tab — see _sampleLookouts's ownPages comment for why that distinction
    // matters throughout this function). The judge, not page selection, is what decided sign-in.
    const landedPage = () => myLivePages()[myLivePages().length - 1] || loginPage;
    await _waitForTicketsCalm(ctx, landedPage);
    const page = landedPage();
    landedUrl = page ? page.url() : "";
    try { state = await _captureState(ctx, session.hostOwned, myLivePages()); } catch (e) {
      if (logFn) logFn("warn", "login_capture_failed", { key, error: e.message });
    }
    if (state) {
      // In the shared context the prover only reloads the login page in a fresh tab, which is what the judge's yes
      // just did: asking again costs a page load and proves nothing new. A launched browser's isolated re-test does.
      const judgeProved = session.hostOwned && (decisionReason === "judge_yes" || decisionReason === "auth_definition_yes");
      [proveOk, accountName] = await Promise.all([
        judgeProved ? true : _proveSession(entryUrl,
          { hostOwned: session.hostOwned, context: ctx, hostRunId: session.hostRunId, browser: session.browser, state, definition: authDefinition }),
        _probeAccountName(page),
      ]);
      if (logFn && !proveOk) logFn("warn", "login_prove_failed", { key });
    }
  }

  try { ctx.off("page", adopt); } catch (_) {}
  for (const p of mine) {
    if (p === loginPage) await _closeSessionPage(session, { page: p, hostTabId });
    else { try { if (!isClosed(p)) await p.close(); } catch (_) {} }
  }

  if (outcome === "reached") {
    if (!state) throw Object.assign(new Error(`Authentication session was not captured for ${key}. Please try again.`), { captureFailed: true });
    return { state: refreshAppState(storedState, state, hosts, claimedElsewhere), protectedUrl: landedUrl, proveOk, accountName };
  }
  if (outcome === "timeout") {
    throw Object.assign(
      new Error(`The login window for ${key} timed out before sign-in finished. Run the skill again to get a new one.`),
      { loginTimedOut: true },
    );
  }
  throw new Error(outcome === "gone"
    ? `The browser was closed before sign-in finished for ${key}.`
    : `The sign-in tab for ${key} was closed before sign-in finished.`);
}

module.exports = { _openInteractiveAuthWindow, _waitForInteractiveAuth };
