"use strict";
// Proving a saved sign-in still works (owns the signed-out baseline cache).

const hostBrowser = require("../host_browser");
const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const loginSignals = require("../sign_in/login_signals");
const { VERIFY_NAV_TIMEOUT_MS, LOGIN_POLL_MS } = require("./settings");
const { AUTH_VALIDATION_TTL_MS } = require("./session_files");
const { _newSessionPage, _closeSessionPage, STEALTH_CONTEXT_OPTIONS } = require("./contexts");

// Live-check stored sessions in throwaway tabs of the session's own context — no separate browser.
// Each entry: { key, navUrl, label, app }. A failure on one entry marks just that entry invalid.
// _isAuthenticated owns the navigation (it attaches its response listener first).
async function _probeInSession(session, entries) {
  const outcomes = new Map();
  await Promise.all(entries.map(async (entry) => {
    let tab;
    try {
      tab = await _newSessionPage(session, { label: entry.label, focus: false });
      outcomes.set(entry.key, await _isAuthenticated(session, tab.page, entry.navUrl, entry.app));
    } catch (_) {
      outcomes.set(entry.key, false);
    } finally {
      if (tab) await _closeSessionPage(session, tab);
    }
  }));
  return outcomes;
}

// ─── Signed-out baseline ───────────────────────────────────────────────────────────────────────
// What a login URL genuinely looks like with NO cookies at all — fetched live, from a throwaway
// incognito context, not guessed from a hostname/redirect/IdP list. This is what replaced host
// matching for deciding "is this session signed in": compare a probe taken WITH the session's
// cookies against this baseline (login_signals.js::isSignedInAgainstBaseline). A login page's
// shape rarely changes, and this runtime process stays up across many execute_skill calls, so the
// fetch is cached per entryUrl for AUTH_VALIDATION_TTL_MS. ponytail: process-memory cache only,
// not disk-persisted like _authValidationCachePath — a runtime restart just re-pays one fetch per
// app; upgrade to a disk cache if cold starts prove costly.
const _baselineCache = new Map(); // entryUrl -> { snapshot, ts }
async function _signedOutBaseline(session, entryUrl) {
  // Execute's shared CDP browser can't create a second isolated context (Target.createBrowserContext
  // is unsupported — see _proveSession's identical host-owned limitation), so there is no way to
  // fetch a truly cookie-less snapshot there. isSignedInAgainstBaseline treats a null baseline as
  // an accepted, weaker fallback (not-login-shaped is all it can tell).
  if (session.hostOwned) return null;
  const hit = _baselineCache.get(entryUrl);
  if (hit && Date.now() - hit.ts < AUTH_VALIDATION_TTL_MS) return hit.snapshot;
  let ctx;
  try {
    ctx = await session.browser.newContext(STEALTH_CONTEXT_OPTIONS); // no storageState = genuinely signed out
    const page = await ctx.newPage();
    await page.goto(entryUrl, { waitUntil: "domcontentloaded", timeout: VERIFY_NAV_TIMEOUT_MS });
    const hasPasswordBox = await evalOn(page, pageScripts.passwordBoxProbe, undefined, 1200);
    const snapshot = { url: page.url(), hasPasswordBox: hasPasswordBox === true };
    _baselineCache.set(entryUrl, { snapshot, ts: Date.now() });
    return snapshot;
  } catch (_) {
    return null;
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
}

// ── Learned auth definitions (P0: Application Authentication Recording) ────────────────────────
// The Playwright-touching half of a login_signals.js::evaluateAuthDefinition observation — mirrors
// conxa_compile/sign_in/auth_learning.py's _navigate_and_observe_sync exactly (same three-context contrast
// idea, see that module's docstring), reading only what evaluate() consumes: no cookie values, no
// response bodies, no query string/fragment retained anywhere. Owns its own navigation to
// definition.probe_url so the response listener is attached before anything loads — a caller that
// already navigated `page` elsewhere gets overridden. probe_url is the address the definition was
// learned at: the app's login_url, or its signed-in (success) page when the sign-in page could not
// tell signed in from signed out (AUTH-23); callers pass the definition's own address, never assume it.
async function _gatherDefinitionObservation(page, probeUrl) {
  const responses = [];
  const onResponse = (resp) => {
    try {
      if (responses.length >= 30) return;
      const rt = resp.request().resourceType();
      if (rt !== "xhr" && rt !== "fetch") return;
      const u = new URL(resp.url());
      responses.push({ method: resp.request().method(), path: u.pathname || "/", status: resp.status() });
    } catch (_) {}
  };
  page.on("response", onResponse);
  let docStatus = null;
  try {
    const nav = await page.goto(probeUrl, { waitUntil: "domcontentloaded", timeout: VERIFY_NAV_TIMEOUT_MS }).catch(() => null);
    docStatus = nav ? nav.status() : null; // the final document, after redirects
    await page.waitForTimeout(1500).catch(() => {}); // let SPA XHRs fired on load settle
  } finally {
    try { page.off("response", onResponse); } catch (_) {}
  }

  let passwordBox = false;
  try { passwordBox = (await evalOn(page, pageScripts.passwordBoxProbe, undefined, 1200)) === true; } catch (_) {}
  let otpLike = false;
  try {
    const pause = await evalOn(page, pageScripts.pauseSignProbe, undefined, 1200);
    if (pause !== EVAL_TIMED_OUT) otpLike = loginSignals.looksPaused(pause);
  } catch (_) {}
  let markers = [];
  try {
    const m = await evalOn(page, pageScripts.authDefinitionMarkersProbe, undefined, 1200);
    if (m !== EVAL_TIMED_OUT && Array.isArray(m)) markers = m;
  } catch (_) {}
  let cookieNames = [];
  // The page's own cookie jar — under Execute, context.cookies() reads the wrong one (AUTH-21).
  try { cookieNames = (await hostBrowser.pageCookies(page)).map((c) => c.name); } catch (_) {}

  return {
    final_url: page.url(),
    password_box: passwordBox,
    otp_like: otpLike,
    markers,
    responses,
    cookie_names: cookieNames,
    doc_status: docStatus,
  };
}

async function _evaluateAgainstDefinition(page, definition) {
  const observation = await _gatherDefinitionObservation(page, definition.probe_url || definition.probeUrl);
  return loginSignals.evaluateAuthDefinition(definition, observation);
}

// The definition-aware judge: same throwaway-tab-of-the-shared-context shape as
// _snapshotLoginEntry, but returns a full evaluateAuthDefinition verdict instead of a raw
// snapshot — _waitForSessionLogin's ladder branch maps "yes"/"no"/"unsure" itself.
async function _probeAuthDefinitionVerdict(session, definition) {
  let tab;
  try {
    tab = await _newSessionPage(session, { label: "verify", focus: false });
    return await _evaluateAgainstDefinition(tab.page, definition);
  } catch (_) {
    return { verdict: "unsure", classes: [] };
  } finally {
    if (tab) await _closeSessionPage(session, tab);
  }
}

// A page that still looks like a sign-in page may be mid client-side redirect: re-read it every
// 200 ms for up to 3 s. Updates `observation` in place; the markers are re-read too, since the ones
// gathered on the login page would otherwise mark the page it redirected to as signed out.
// Python twin: recorder/session_probe.py::_settle_off_login.
async function _settleOffLogin(page, observation) {
  const deadline = Date.now() + 3000;
  while (loginSignals.looksLikeSessionLogin(observation) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    let passwordBox = false;
    try { passwordBox = (await evalOn(page, pageScripts.passwordBoxProbe, undefined, 1200)) === true; } catch (_) {}
    let markers = [];
    try {
      const m = await evalOn(page, pageScripts.authDefinitionMarkersProbe, undefined, 1200);
      if (m !== EVAL_TIMED_OUT && Array.isArray(m)) markers = m;
    } catch (_) {}
    observation.final_url = page.url();
    observation.password_box = passwordBox;
    observation.markers = markers;
  }
}

// Is this app's saved session still signed in? Navigates `page` to the app's login address and
// applies login_signals.js::classifySession, the one rule Build Studio's Check now / Check all /
// recording gate share (recorder/session_probe.py::_probe_group_sessions_sync). `app`: { success_url,
// auth_definition }. Only a positive "ready" counts; "expired" and "unverified" are both false.
async function _isAuthenticated(session, page, entryUrl, app = {}) {
  try {
    const definition = app.auth_definition;
    const observation = await _gatherDefinitionObservation(
      page, (definition && (definition.probe_url || definition.probeUrl)) || entryUrl);
    // A learned rule decides alone; the settle loop and the baseline are the generic path's.
    if (!definition) await _settleOffLogin(page, observation);
    const baseline = definition ? null : await _signedOutBaseline(session, entryUrl);
    // No baseline (Execute cannot make one, or the cookie-less fetch was blocked or timed out) falls back to "not
    // login-shaped": a failed baseline fetch is no evidence the sign-in is bad. A password box or a sign-in address
    // still reads signed out, so a signed-out app never passes on this.
    const state = loginSignals.classifySession(observation, baseline, app, { noBaselineOk: true });
    // A person's "I'm signed in" stands for a site this generic check cannot judge (no learned rule): its login page
    // looks the same signed in or out, so "expired" and "unverified" are no evidence against them. A run that really
    // is signed out is still caught mid-run by the sign-in-redirect check.
    if (!definition && app.person_confirmed === true) return true;
    return state === "ready";
  } catch (_) {
    return false;
  }
}

// ── Multi-signal login-completion detection ─────────────────────────────────────────────────
// See login_signals.js's header for the vocabulary. This section is the Playwright-touching
// half (signal gathering); login_signals.js is the pure decision half. Shared by both
// _waitForSessionLogin and _waitForInteractiveAuth in login_window.js so the two never grow independently
// drifting copies of the same rule.

// Judge: re-ask the login entry URL in the background, in a throwaway tab of the SAME context —
// once before sign-in even starts (the "before" snapshot) and again whenever a lookout fires
// afterwards — and hand both snapshots to login_signals.js::judgeFromSnapshots for the actual
// before/after compare (docs/artifacts/login-desk.html "Ask for the login page again"). The "after"
// call is gated by the caller to run only when a lookout has just fired — never on a timer — so a
// bot-protected site's login page isn't hit any more than the person's own navigation already hits
// it. Returns `{ url, hasPasswordBox }`, or null if the probe itself failed (network hiccup,
// timeout) — the pure layer treats that as "can't tell" either way.
async function _snapshotLoginEntry(session, entryUrl) {
  let tab;
  try {
    tab = await _newSessionPage(session, { label: "verify", focus: false });
    await tab.page.goto(entryUrl, { waitUntil: "domcontentloaded", timeout: VERIFY_NAV_TIMEOUT_MS });
    // Read until it shows a way to sign in, or says the same twice: at first a script-drawn page shows nothing.
    let view = await _signInView(tab.page);
    for (let i = 0; i < 3 && view !== "sign_in"; i++) {
      await new Promise((r) => setTimeout(r, LOGIN_POLL_MS));
      const next = await _signInView(tab.page);
      const settled = next === view && next !== "empty";
      view = next;
      if (settled) break;
    }
    if (view === "empty") return null; // never drawn: can't tell, which is never "already signed in"
    const hasPasswordBox = view === "sign_in" || (await evalOn(tab.page, pageScripts.passwordBoxProbe, undefined, 1200)) === true;
    return { url: tab.page.url(), hasPasswordBox }; // hasPasswordBox here = "it asks for a sign-in"
  } catch (_) {
    return null;
  } finally {
    if (tab) await _closeSessionPage(session, tab);
  }
}

async function _signInView(page) {
  try {
    const view = await evalOn(page, pageScripts.signInViewProbe, undefined, 1200);
    return view === EVAL_TIMED_OUT ? "empty" : view;
  } catch (_) {
    return "empty"; // mid-navigation
  }
}

// The judge's actual verdict: judgeFromSnapshots' relative before/after compare, falling back to
// the ABSOLUTE signed-out baseline compare (_signedOutBaseline / isSignedInAgainstBaseline) when
// before/after read the same address — the case a fast sign-in (no visible URL change on the login
// entry itself between the pre-window snapshot and this ask) leaves genuinely inconclusive by the
// relative compare alone. The baseline fallback only ever resolves "yes", never "no": a wrong or
// stale cached baseline must not actively BLOCK the backup-agreement rule (ladderVerdict's
// judge==="no" branch waits outright), it should just leave the ladder to decide some other way.
async function _judgeVerdict(session, entryUrl, beforeSnapshot, after) {
  const relative = loginSignals.judgeFromSnapshots(beforeSnapshot, after);
  // "yes_sent_on": it asked for a sign-in before and now sends us somewhere else. Proof by itself, see _loginDecider.
  if (relative !== null) return relative === "yes" && loginSignals.looksLikeLoginAnswer(beforeSnapshot) ? "yes_sent_on" : relative;
  if (!after) return null;
  const baseline = await _signedOutBaseline(session, entryUrl);
  return baseline && loginSignals.isSignedInAgainstBaseline(baseline, after) ? "yes" : null;
}

// Prover: verify the just-captured session actually authenticates before reporting success. A
// launched (non-host-owned) browser gets a true isolated re-test — a brand new context seeded
// with nothing but the captured `state` — which is what catches a site that keeps part of its
// login in page-memory that was never written to a cookie or localStorage (so it was never really
// captured at all). A host-owned (Conxa Execute) session can't do that: Electron's CDP target
// implements neither Target.createBrowserContext nor Target.createTarget (see host_browser.js),
// so there is exactly one context for every run in the panel. That branch re-tests in a fresh TAB
// of the same shared context instead — weaker (it still shares the context's other cookies) but
// still catches the same page-memory-only failure a same-context re-test can reach. A real,
// accepted gap for host-owned logins — see docs/TRD.md §4.7's CDP-context limitation.
// ponytail: reload-in-shared-context for host-owned, not a true isolated context — upgrade if
// Electron ever exposes Target.createBrowserContext.
async function _proveSession(entryUrl, { hostOwned, context, hostRunId, browser, state, definition }) {
  if (!entryUrl) return true;
  if (hostOwned) {
    let tab;
    try {
      const opened = await hostBrowser.openTab({ context, runId: hostRunId, label: "verify", focus: false });
      tab = opened;
      // hostOwned:true short-circuits _signedOutBaseline to null (no isolated context available —
      // see its own comment); _isAuthenticated falls back to its weaker, accepted best-effort check.
      // A definition, when present, sidesteps that gap entirely — it needs no isolated baseline.
      return await _isAuthenticated({ hostOwned: true }, tab.page, entryUrl, { auth_definition: definition });
    } catch (_) {
      return false;
    } finally {
      if (tab) {
        try { if (!tab.page.isClosed()) await tab.page.close(); } catch (_) {}
        if (tab.tabId) await hostBrowser.release({ runId: hostRunId, tabId: tab.tabId }).catch(() => {});
      }
    }
  }
  let freshCtx = null;
  try {
    freshCtx = await browser.newContext({ storageState: state });
    const page = await freshCtx.newPage();
    return await _isAuthenticated({ hostOwned: false, browser }, page, entryUrl, { auth_definition: definition });
  } catch (_) {
    return false;
  } finally {
    if (freshCtx) await freshCtx.close().catch(() => {});
  }
}

// AUTH-8 — "Signed in as ___": a best-effort, never-blocking positive confirmation. A miss (no
// plausible marker found, or the probe itself fails) is silent — this never becomes a warning,
// unlike the Prover above. Run once, on the page that actually landed the sign-in.
async function _probeAccountName(page) {
  if (!page) return "";
  try {
    const name = await evalOn(page, pageScripts.accountNameProbe, undefined, 1500);
    return name && name !== EVAL_TIMED_OUT ? name : "";
  } catch (_) {
    return "";
  }
}

module.exports = {
  _signInView,
  _snapshotLoginEntry,
  _judgeVerdict,
  _proveSession,
  _probeAccountName,
  _probeAuthDefinitionVerdict,
  _probeInSession,
  _isAuthenticated,
  _signedOutBaseline,
};
