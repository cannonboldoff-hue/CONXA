"use strict";
// Browser contexts and probe sessions: opening, closing and tearing down.

const { chromium } = require("../host_bridge").hostRequire("playwright");
const hostBrowser = require("../host_browser");
const sessions = require("../sign_in/browser_session");
const sessionBucket = require("../sign_in/session_bucket");
const { RUN_VIEWPORT, runViewport } = require("../page/page_geometry");

// Shared context options for any Chromium instance that talks to a real target site
// (interactive login, session validation) — matches a normal desktop browser closely
// enough that bot-protected sites (Render, Google OAuth) don't reject it outright.
// The one page size every run sees now lives in page_geometry.js (RUN_VIEWPORT).

const STEALTH_CONTEXT_OPTIONS = {
  // The browser says which computer it is on: a Windows string on a Mac would contradict the rest of what
  // the page can read (fonts, screen, navigator.platform) and is a tell for bot detection.
  userAgent: process.platform === "darwin"
    ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  viewport: RUN_VIEWPORT,
  // No `locale`: Playwright would then send that one bare language, which some sites refuse (PG-11). A visible window's own is right; one without a window is given its list in _buildExecContext.
  timezoneId: "America/New_York",
};

async function _maskAutomation(page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3] });
  });
}

// ─── Browser sessions (registry in browser_session.js) ─────────────────────────
// EVERY live Chromium — headless or visible — is a registered session, so the 5-instance cap holds
// for all of them. A session is a LEASE (RT-3): a run holds it `busy` for the whole execution (and
// through a parked recovery); the idle timer only starts once it is released; two concurrent runs
// never share one live context (tabs.js's popup registry and the per-run download listener both
// assume exactly one run per context), so a call that finds its session leased gets its own.
//
// A parked session skips pre-flight on reuse — it only proves the browser is still alive, not that
// the logins are, a real staleness window (authentication is pre-flight-only, so an expiry inside
// it surfaces mid-run instead). Kept short rather than re-validating on every hit, which would add
// a probe's worth of latency to the common nothing-expired case. A visible run's session is not
// parked: server/execute/end.js closes its browser at teardown and release() then drops the dead entry at once.

// A session is one Chromium keyed by what it is authenticated for — the group, whose every app it
// is signed in to. A host-owned (Execute) session also carries its run id — its views live under
// that id in Execute's panel, so another run must not inherit them.
function _sessionKey(workspace_id, opts, headless) {
  const host = !headless && opts.runId && hostBrowser.endpoint() ? `::host:${opts.runId}` : "";
  // A browser checked for fewer apps is never reused for a workflow that needs more.
  const apps = Array.isArray(opts.visitedAppIds) ? `::${[...opts.visitedAppIds].sort().join(",")}` : "";
  return `${workspace_id}::${opts.groupId || ""}::${sessionBucket.bucketOf(opts.bucket)}::${headless ? `h:${_headlessLocale(opts)}` : "w"}${host}${apps}`;
}

// The language the workflow was recorded in; en-US when an older workflow does not say.
const _headlessLocale = (opts) => (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(opts.locale || "") ? opts.locale : "en-US");

// Registers a new Chromium (or Execute view) for `key`, seeded with `stored`. Reuses a parked one if
// there is one; refuses (-> { refused, message }) when every slot is leased. The session object
// carries its own close(), which is the ONE teardown seam (teardownExecBrowser).
function _openSession(key, stored, headless, opts = {}) {
  return sessions.acquire(key, {
    create: async () => {
      const built = await _buildExecContext(stored, headless, opts);
      const session = { ...built, hostRunId: built.hostOwned ? opts.runId : undefined };
      session.close = () => teardownExecBrowser({
        browser: session.browser, context: session.context, hostOwned: session.hostOwned, runId: session.hostRunId,
      });
      return session;
    },
  });
}

// What every caller of getCachedBrowser/getAuthContext gets for a ready session. `leaseKey` is the
// registry id server/execute hands back to releaseCachedBrowser.
function _sessionResult(session, id, extra = {}) {
  if (extra.protectedUrl !== undefined) session.protectedUrl = extra.protectedUrl;
  return {
    browser: session.browser, context: session.context, page: session.page,
    hostOwned: session.hostOwned, hostRunId: session.hostRunId,
    protectedUrl: session.protectedUrl || "", leaseKey: id, ...extra,
  };
}
async function _openSessionResult(key, stored, headless, opts, extra) {
  const r = await _openSession(key, stored, headless, opts);
  return r.refused ? r : _sessionResult(r.session, r.id, extra);
}

// A throwaway or sign-in tab inside a session. A launched context makes its own page; Execute's
// Electron target can't (see host_browser.js), so it asks Execute for a labelled view instead and
// keeps the tab id, which is what lets just this one view be closed later.
async function _newSessionPage(session, { label, focus, loginKey } = {}) {
  if (session.hostOwned) {
    const { page, tabId } = await hostBrowser.openTab({ context: session.context, runId: session.hostRunId, label, focus, loginKey });
    return { page, hostTabId: tabId };
  }
  return { page: await session.context.newPage() };
}
async function _closeSessionPage(session, { page, hostTabId }) {
  try { if (!page.isClosed()) await page.close(); } catch (_) {}
  if (session.hostOwned && hostTabId) await hostBrowser.release({ runId: session.hostRunId, tabId: hostTabId });
}

// Ends a run's lease on a session (no-op for a null leaseKey). Re-arms the idle timer from this
// moment, not from when the lease was acquired, so a long execution is never reaped mid-run.
function releaseCachedBrowser(leaseKey, opts) {
  if (!leaseKey) return;
  sessions.release(leaseKey, opts);
}

// opts.runId, when set, is Execute's cue to borrow its own browser view instead of
// launching one (see host_browser.js). Only reachable when headless is false — a
// borrowed browser is always visible, by definition of what Execute uses it for —
// and only when CONXA_HOST_BROWSER_CDP is actually set, so every other client
// (Claude Desktop, the scheduler, the Build Studio sandbox) never even attempts it.
// A failure at any step (connect, view creation, seeding) falls through to the
// normal launch below and logs why — a run must never hard-fail over Execute's
// panel being unavailable.
async function _buildExecContext(stored, headless = false, opts = {}) {
  // The recording's width and the height it was made at (opts.viewportHeight, from the manifest). A
  // host panel that lets the height follow its pane (Studio) reads `fit`; one that doesn't (an older
  // Execute) drops it and shows the page at this size.
  const viewport = runViewport(opts.viewportHeight);
  if (!headless && opts.runId && hostBrowser.endpoint()) {
    try {
      return await hostBrowser.acquire({ runId: opts.runId, storageState: stored, label: opts.label, viewport: { ...viewport, fit: "width" } });
    } catch (e) {
      if (opts.logFn) opts.logFn("warn", "host_browser_fallback", { run_id: opts.runId, error: e.message });
    }
  }
  // Without a window Chromium names no languages, which some sites refuse, and writes dates this computer's way (PG-13).
  // The list is the one the app's panel sends (browser_panel.js); `--lang` makes the page's own dates and language match.
  const locale = headless ? _headlessLocale(opts) : "";
  const languages = [...new Set([locale, locale.split("-")[0], "en-US", "en"])].map((l, i) => (i ? `${l};q=0.${10 - i}` : l)).join(",");
  const browser = await chromium.launch({
    headless,
    // A scheduled run's window opens minimized: it is a real window (a person can sign in on it) but never takes focus.
    args: ["--disable-blink-features=AutomationControlled", ...(opts.minimized && !headless ? ["--start-minimized"] : []),
      ...(headless ? [`--lang=${locale}`] : [])],
  });
  const context = await browser.newContext({
    storageState: stored, acceptDownloads: true, viewport,
    ...(headless ? { extraHTTPHeaders: { "Accept-Language": languages } } : {}),
  });
  return { browser, context };
}

// The one place a watch-mode run's browser/context gets torn down. Replaces four
// near-identical `if (watch) { await _context.close(); await _browser.close(); }`
// blocks that used to live at each of server.js's teardown sites — a launched
// browser really is closed there, but a host-owned one (Execute's panel) is only
// ever disconnected: closing it would tear down Execute's whole browser process,
// panel and all, out from under the user. Doing this in one shared function is the
// point — a call site that forgot the `hostOwned` check would silently kill
// Execute's browser mid-session, and the fix belongs where every teardown path
// routes through, not patched into each one by hand.
async function teardownExecBrowser({ browser, context, hostOwned, runId }) {
  if (!browser) return;
  if (hostOwned) {
    await browser.close().catch(() => {}); // CDP connection: disconnect only
    if (runId) await hostBrowser.release({ runId }); // tell Execute to destroy the view
    return;
  }
  if (context) await context.close().catch(() => {});
  await browser.close().catch(() => {});
}

async function gracefulShutdown() {
  await sessions.closeAll();
  process.exit(0);
}

module.exports = {
  _newSessionPage,
  _closeSessionPage,
  STEALTH_CONTEXT_OPTIONS,
  _maskAutomation,
  _sessionKey,
  _sessionResult,
  _openSessionResult,
  _openSession,
  releaseCachedBrowser,
  teardownExecBrowser,
  gracefulShutdown,
  _buildExecContext,
};
