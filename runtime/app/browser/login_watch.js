"use strict";
// Watching a sign-in in progress: the human override file, lookouts and the decider.

const fs = require("fs");
const path = require("path");
const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const loginSignals = require("../sign_in/login_signals");
const {
  CONXA_DIR,
  LOGIN_TIMEKEEPER_BUDGET_MS,
  LOGIN_TIMEKEEPER_POLL_MS,
  LOGIN_BACKUP_AGREE_MS,
  LOGIN_HUMAN_PROMPT_MS,
  LOGIN_POLL_MS,
} = require("./settings");
const { _signInView } = require("./signed_in");

// AUTH-6: "I'm done signing in" — a plain file-drop signal, same shape as handover.js's own resume
// mechanism (existence-only, unauthenticated — same OS user, same machine, no new exposure that
// doesn't already exist) but rooted at CONXA_DIR rather than CONXA_DATA_DIR: CONXA_DIR is what
// Conxa Execute's Electron process actually resolves and forwards (runtime_path.js + mcp_client.js),
// while CONXA_DATA_DIR is computed only inside this runtime process and never travels back to
// Execute — rooting there would leave Execute's own button unable to find the right directory.
const LOGIN_DONE_DIR = path.join(CONXA_DIR, "login-done");
function _humanOverrideFile(key) {
  return path.join(LOGIN_DONE_DIR, `${key}.cmd`);
}
// Checked once per poll tick in both wait functions, BEFORE the ladder verdict — a hit is an
// unconditional "save", bypassing judge/backup-agreement/even a currently-showing pause sign. The
// human is the authority of last resort (docs/artifacts/login-desk.html's third door into save).
// Consumes the file on the way past, same as handover.js's file-drop signal.
function _checkHumanOverride(key) {
  const file = _humanOverrideFile(key);
  try {
    if (!fs.existsSync(file)) return false;
    fs.unlinkSync(file);
    return true;
  } catch (_) {
    return false;
  }
}

// One tick's lookout read across every currently-live candidate page owned by this login. Mutates
// `state` in place (firedAt for the backup rule, sawControl so "gone" can only fire after a
// way to sign in was actually seen, ticketBaseline for the newTickets lookout) since this runs inside a
// setInterval tick, where threading a return value back out is more awkward than the mutation it
// would produce anyway. Returns { paused } — the one signal every caller needs synchronously,
// right now, to gate saving.
// `ownPages` are pages we KNOW belong to this one login (the login tab and pages it opened — see
// both callers below); password-box, pause-sign and the ticket signature all read ONLY these,
// never a sibling app's own tabs sharing the same launched context (the "cold start, N apps" case).
async function _sampleLookouts(state, { ownPages, context }, nowMs) {
  let anyControl = false; // a way to sign in is on screen
  let anyPaused = false;
  let anyArrived = false;
  let anyInApp = false; // arrived, with something to click
  let anyOnSignIn = false;
  const addresses = [];
  for (const p of ownPages) {
    try { addresses.push(loginSignals.addressOf(p.url())); } catch (_) {}
    let hasPw = false;
    try {
      const probe = await evalOn(p, pageScripts.passwordBoxProbe, undefined, 1200);
      hasPw = probe === true;
    } catch (_) {}
    const view = await _signInView(p);
    const asks = hasPw || view === "sign_in";
    if (asks) anyControl = true;
    try {
      const pauseProbe = await evalOn(p, pageScripts.pauseSignProbe, undefined, 1200);
      if (pauseProbe !== EVAL_TIMED_OUT && loginSignals.looksPaused(pauseProbe)) anyPaused = true;
    } catch (_) {}
    // Landed: this page's OWN current state doesn't look like a login answer any more — an
    // instant, LEVEL check (unlike passwordGone/newTickets below, which need to have observed a
    // PRIOR state to detect a change), so a fast multi-step flow (password -> OTP -> app) that
    // races past the poll interval before any earlier state gets sampled still gets caught the
    // first tick that lands on the finished page. This is the generic, host-list-free replacement
    // for the old "journey" lookout's per-tick absolute check.
    try {
      const url = p.url();
      if (!loginSignals.looksLikeLoginAnswer({ url, hasPasswordBox: asks })) {
        // Off the sign-in once it reads so twice running at one address: a form drawn by script comes late.
        const at = view === "empty" ? "" : loginSignals.addressOf(url);
        if (at && state.offAt.get(p) === at) {
          anyArrived = true;
          if (view !== "text") anyInApp = true;
        }
        state.offAt.set(p, at);
      } else {
        state.offAt.delete(p);
        state.sawSignIn = true;
        anyOnSignIn = true;
        // Mid-flow = this sign-in tab has moved on from its first screen (next step, password box
        // shown or gone) and is still on the sign-in. Latched: once the person has started, only
        // leaving the sign-in pages clears it. An untouched tab stays probe-able, so a sign-in
        // finished in some other tab is still caught by the judge.
        const sig = `${loginSignals.addressOf(url)}|${hasPw}`;
        if (!url.startsWith("about:")) {
          if (!state.startSig.has(p)) state.startSig.set(p, sig);
          else if (state.startSig.get(p) !== sig) state.progressed = true;
        }
      }
    } catch (_) {}
  }
  if (anyArrived && state.firedAt.landed === undefined) state.firedAt.landed = nowMs;

  // "Sign-in gone" (password box or other way to sign in) only fires once one was actually observed first — a page
  // still drawing itself has none yet.
  if (state.sawControl && !anyControl && state.firedAt.passwordGone === undefined) {
    state.firedAt.passwordGone = nowMs;
  }
  if (anyControl) { state.sawControl = true; state.sawSignIn = true; }

  // New tickets: the context's cookie jar / storage keys have changed shape since BEFORE the login
  // window opened — a fully generic backup signal (no host/URL reasoning at all), replacing the
  // old "journey" lookout's hardcoded identity-provider host list. state.ticketBaseline is seeded
  // by the caller (beginInteractiveAuth) from a snapshot taken before the window opens, same
  // timing as beforeSnapshot for the judge — NOT lazily from this function's first sample, which
  // would race a sign-in finished (in another tab) faster than one poll interval and silently
  // absorb it as "already there". A session with no pre-window snapshot available (the
  // standalone-browser fallback, no context yet) falls back to establishing it from the first
  // sample instead.
  const ticketsNow = await _ticketSignatureNow(context, ownPages[ownPages.length - 1]);
  if (!state.ticketBaseline) {
    state.ticketBaseline = ticketsNow;
  } else if (state.firedAt.newTickets === undefined && loginSignals.ticketsChanged(state.ticketBaseline, ticketsNow)) {
    state.firedAt.newTickets = nowMs;
  }

  return { paused: anyPaused, onSignIn: anyOnSignIn && state.progressed, address: addresses.join(" "),
    asks: anyControl, arrived: anyArrived, inApp: anyInApp };
}

// Tickets signature for ONE representative page (whichever live candidate is passed in) plus the
// context-wide cookie jar — cookies are context-scoped in Playwright, so reading them once per
// tick from the context itself (rather than per-page) is both cheaper and unambiguous.
async function _ticketSignatureNow(context, page) {
  let cookieNames = [];
  try { cookieNames = (await context.cookies()).map((c) => c.name); } catch (_) {}
  let storageKeyCounts = {};
  if (page) {
    try {
      const counts = await evalOn(page, pageScripts.storageKeyCounts, undefined, 1200);
      if (counts !== EVAL_TIMED_OUT && counts) storageKeyCounts = counts;
    } catch (_) {}
  }
  return loginSignals.ticketSignature({ cookieNames, storageKeyCounts });
}

// Timekeeper: wait for the ticket signature to stop changing before saving — replaces a flat
// settle delay with "two consecutive samples match, or a budget runs out", the same shape
// settle.js already uses for a different signal (DOM shape, not ticket names/counts).
async function _waitForTicketsCalm(context, getRepresentativePage, {
  budgetMs = LOGIN_TIMEKEEPER_BUDGET_MS, pollMs = LOGIN_TIMEKEEPER_POLL_MS,
} = {}) {
  const deadline = Date.now() + budgetMs;
  // Deliberately does NOT take a baseline sample before the loop starts. The artifact's own "late
  // pass" walkthrough shows the FIRST timekeeper check after a ticket fires still reporting "still
  // changing" even though nothing has fired since — two SEPARATE post-decision polls must agree,
  // not "whatever was true the instant we decided to save" vs. the first poll. Without this, a
  // write that lands between the decision and the first poll (the exact "late pass" case) can
  // pass unnoticed: the pre-loop baseline and the first sample would both already include it,
  // reading as "unchanged" from tick one.
  let prev = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, Math.min(pollMs, Math.max(0, deadline - Date.now()))));
    const sig = await _ticketSignatureNow(context, getRepresentativePage());
    if (prev && loginSignals.sameTickets(prev, sig)) return;
    prev = sig;
  }
}

// The poll tick both login waits share: human override → already signed in → lookouts → judge →
// ladder. Resolves to the reason to save the session, or null to keep waiting. `ownPages()` is
// only this login's own tabs (never a sibling app's — see _sampleLookouts); `askJudge()` is the
// caller's before/after re-probe, asked once a NEW lookout has fired or this login's tabs moved to
// another page, never while a previous ask is in flight, a pause sign is up, or the person is
// part-way through the sign-in. The backup rule only counts once the judge has answered for the
// page they are on now (ladderVerdict's judgeSettled). With a learned `authDefinition` the probe REPLACES both
// the baseline judge and the backup-agreement rule: only a confident "yes" saves.
function _loginDecider({ key, beforeSnapshot, ticketBaseline, authDefinition, context, ownPages, askJudge }) {
  const lookoutState = { firedAt: {}, sawControl: false, sawSignIn: false, offAt: new Map(), ticketBaseline, startSig: new Map(), progressed: false };
  let judgeVerdict = null; // "yes" | "no" | null ("can't tell" — see login_signals.js)
  let judgeSentOn = false; // the yes is proof by itself, wherever the person signed in
  let judging = false;
  let judgedAtFiredCount = 0;
  let judgedAtAddress = "";
  let answeredAtAddress = null; // the own-tab address the judge's latest answer is about
  return async function decide() {
    // AUTH-6: the human said so — an unconditional save, bypassing everything below.
    if (_checkHumanOverride(key)) return "human_override";

    const nowMs = Date.now();
    const { paused, onSignIn, address, asks, arrived, inApp } = await _sampleLookouts(
      lookoutState, { ownPages: ownPages(), context }, nowMs);
    // The old sign-in still working: our tab went straight into the app and never showed a sign-in. A closed tab
    // is not in the app, and a learned rule decides alone.
    if (inApp && !asks && !paused && !lookoutState.sawSignIn && !authDefinition && loginSignals.alreadySignedIn(beforeSnapshot)) {
      return "already_signed_in";
    }
    const firedCount = Object.keys(lookoutState.firedAt).length;
    if (loginSignals.shouldAskJudge({ firedCount, judgedAtFiredCount, judgeVerdict, judging, paused, onSignIn, address, judgedAtAddress })) {
      judging = true;
      judgedAtFiredCount = firedCount;
      judgedAtAddress = address;
      askJudge()
        .then((v) => {
          // A learned rule's yes is positive evidence too.
          judgeSentOn = v === "yes_sent_on" || (Boolean(authDefinition) && v === "yes");
          judgeVerdict = v === "yes_sent_on" ? "yes" : v;
        })
        .catch(() => {})
        .finally(() => { judging = false; answeredAtAddress = judgedAtAddress; });
    }
    // Never while a way to sign in is on screen, unless the sign-in address now sends us on: then it was finished in
    // another tab. A lesser "yes" heard over a form is dropped, so it is asked again once the form is gone.
    if (asks && !judgeSentOn) {
      if (judgeVerdict === "yes") judgeVerdict = null;
      return null;
    }
    // Without a tab of ours off the sign-in (not drawn yet, or closed: closing is never signing in), only proof that
    // the sign-in worked anyway ends it (finished in another tab).
    if (!arrived && !judgeSentOn) return null;
    if (authDefinition) return !paused && !onSignIn && judgeVerdict === "yes" ? "auth_definition_yes" : null;
    const verdict = loginSignals.ladderVerdict({
      paused, onSignIn, judge: judgeVerdict, judgeSettled: !judging && answeredAtAddress === address,
      firedAt: lookoutState.firedAt, nowMs, agreeMs: LOGIN_BACKUP_AGREE_MS,
    });
    return verdict.action === "save" ? verdict.reason : null;
  };
}

// Poll + hard deadline + the "taking unusually long" diagnostic; the returned function stops all three.
// A closed login tab ends the wait when nothing learned says otherwise; in the app (host-owned) it always does: the
// person closing the window is a choice, never a reason to hold the run lock for the whole wait (BUG-23).
function _closedEndsWait({ authDefinition, hostOwned }) {
  return !authDefinition || !!hostOwned;
}

function _loginTimers({ key, logFn, waitMs, onTick, onTimeout }) {
  const humanPrompt = setTimeout(() => {
    if (logFn) logFn("info", "login_signal_inconclusive", { key, waitedMs: LOGIN_HUMAN_PROMPT_MS });
  }, LOGIN_HUMAN_PROMPT_MS);
  const poll = setInterval(onTick, LOGIN_POLL_MS);
  const deadline = setTimeout(onTimeout, waitMs);
  return () => { clearInterval(poll); clearTimeout(deadline); clearTimeout(humanPrompt); };
}

module.exports = {
  _loginDecider,
  _waitForTicketsCalm,
  _loginTimers,
  _closedEndsWait,
  _ticketSignatureNow,
  _checkHumanOverride,
  _humanOverrideFile,
  LOGIN_DONE_DIR,
};
