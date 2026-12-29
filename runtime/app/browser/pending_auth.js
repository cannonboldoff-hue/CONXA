"use strict";
// Sign-ins in progress, one per key (owns the pending map).

const { _writeLanding, _persistSession, _loadSessionForKey, _writeValidationCache } = require("./session_files");
const { _snapshotLoginEntry } = require("./signed_in");
const { _ticketSignatureNow } = require("./login_watch");
const { _openInteractiveAuthWindow, _waitForInteractiveAuth } = require("./login_window");

// Per-workspace handle for an in-flight (or just-finished) interactive login window, so a
// second execute_skill call while the window is open doesn't spawn a second one.
const _pendingAuth = new Map();

// Open a headed Chromium window for the user to log in. The launch itself (the fast,
// synchronous part) is awaited here, so a genuine failure — chromium missing/mid-install,
// launch permission error, bad navigation — is returned to the caller as the real error
// instead of the misleading "window opened" message. Once the window is open, waiting
// for the user to actually sign in happens in the background; the window disconnecting
// with no session captured (user closed it before signing in) reopens once, then gives
// up — the next call to this function starts a fresh attempt.
async function beginInteractiveAuth(workspace_id, targetUrl, opts = {}) {
  const { storedState, protectedUrl, authManager, sessionsDir, logFn, runId, label, session, hosts, claimedElsewhere, onSettled, authDefinition } = opts;

  const existing = _pendingAuth.get(workspace_id);
  if (existing && existing.status === "pending") {
    return { authPending: true, loginUrl: targetUrl, key: workspace_id, reason: "already_open",
      message: `A login window for ${label || workspace_id} is already open. Sign in there.` };
  }
  const reopened = existing && existing.status === "done" && existing.outcome === "abandoned";

  // The "before" snapshot (docs/artifacts/login-desk.html "Ask for the login page again"), taken
  // in a throwaway tab BEFORE the visible login window opens — so it can never race the person's
  // own sign-in and misread an already-fresh session as "before". Only possible for the in-session
  // case: the launched-browser fallback (an unattended run with no session yet) has no context to
  // borrow a throwaway tab from at this point, so it skips the snapshot and the judge stays null,
  // leaving the backup-agreement rule (password-box-gone + new-tickets) to decide alone.
  // ponytail: no before-snapshot for that fallback — add one (its own short-lived browser) if that
  // path turns out to need the judge's precision too.
  const beforeSnapshot = session ? await _snapshotLoginEntry(session, targetUrl).catch(() => null) : null;
  // Same reasoning for the newTickets lookout's own baseline: captured HERE, before the window
  // opens, not lazily on the wait loop's first poll tick. A sign-in finished in some OTHER tab
  // (elsewhere in the shared context) can complete faster than one poll interval — the ticket
  // baseline must predate that possibility or it silently absorbs the change as "already there".
  const ticketBaseline = session ? await _ticketSignatureNow(session.context, null).catch(() => null) : null;

  let opened;
  try {
    opened = await _openInteractiveAuthWindow(workspace_id, targetUrl, { storedState, runId, logFn, label, session });
  } catch (e) {
    // authPending stays true so the existing "gate on auth" handling in callers still
    // fires (they only branch on this flag) — only the message differs, carrying the
    // real failure instead of a claim that a window opened.
    return { authPending: true, loginUrl: targetUrl, key: workspace_id, reason: "launch_failed", message: e.message, launchFailed: true };
  }

  const handle = { status: "pending", outcome: null };
  _pendingAuth.set(workspace_id, handle);

  // Callers (the execute_skill gate, the `authenticate` tool) await this via awaitInteractiveAuth.
  // The body never rejects — every failure lands in handle.outcome/message below.
  // Runs before `settled` resolves, so whoever awaits the outcome sees the session already released.
  const settle = () => { try { if (onSettled) onSettled(handle); } catch (_) {} };
  handle.settled = (async () => {
    let lastErr = null;
    let currentlyOpen = opened;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { state, protectedUrl: landedUrl, proveOk, accountName } = await _waitForInteractiveAuth(workspace_id, currentlyOpen,
          { protectedUrl, storedState, hosts, claimedElsewhere, entryUrl: targetUrl, logFn, beforeSnapshot, ticketBaseline, authDefinition });
        try { await _persistSession(workspace_id, state, authManager, sessionsDir, logFn); }
        catch (e) { throw Object.assign(e, { captureFailed: true }); }
        // docs/artifacts/login-desk.html "Follow the journey": remember where THIS sign-in actually
        // landed, so a later run (or the judge's own snapshot) has a real address to check even
        // when the app was configured with no success_url at all.
        _writeLanding(workspace_id, landedUrl);
        // Just signed in inside the very context the run will use — nothing left to prove, so stamp
        // the validation cache instead of making the next pre-flight probe it again.
        if (session) {
          try {
            const { sessionPath } = await _loadSessionForKey(workspace_id, authManager, logFn);
            if (sessionPath) _writeValidationCache(workspace_id, sessionPath);
          } catch (_) {}
        }
        handle.status = "done";
        handle.outcome = "captured";
        // The Prover (see _proveSession) already ran inside the wait — a failure here doesn't
        // block the save (docs/artifacts/login-desk.html's own "Login lost on save" scenario
        // still saves), it just means the customer is told now instead of on their next run.
        if (proveOk === false) {
          handle.message = `Signed in to ${label || workspace_id}, but a fresh check couldn't confirm the saved sign-in actually works — ` +
            `it may fail next time you run this skill. Try signing in again if it does.`;
        }
        // AUTH-8: best-effort, positive-only — never overrides a prove-failure warning above, and
        // a miss (accountName === "") sets nothing rather than an empty string.
        if (accountName) handle.accountName = accountName;
        settle();
        return;
      } catch (e) {
        lastErr = e;
        if (logFn) logFn("warn", "login_attempt_failed", { key: workspace_id, attempt, error: e.message });
        // Reopen a fresh window for the retry — the previous one is already closed
        // (disconnected is what got us here). A timeout is different: nobody is there, so
        // reopening would just put another unattended window up. So is a failure AFTER the person
        // signed in (capturing or saving it): a fresh sign-in tab would just ask them again for
        // something they already did — the AUTH-20 "signed in, then asked to sign in again" loop.
        if (e.loginTimedOut || e.captureFailed) break;
        // In the app a closed panel is always the person's choice: it ends the sign-in, no second window.
        if (attempt === 0 && !(currentlyOpen.hostOwned || (session && session.hostOwned))) {
          try {
            currentlyOpen = await _openInteractiveAuthWindow(workspace_id, targetUrl, { storedState, runId, logFn, label, session });
          } catch (e2) {
            lastErr = e2;
            break;
          }
        }
      }
    }
    handle.status = "done";
    handle.outcome = "abandoned";
    handle.message = lastErr && lastErr.message;
    settle();
  })();

  const message = reopened
    ? `The previous login window for ${workspace_id} was closed before signing in. Opened a new one — sign in there, then re-run the skill.`
    : `Opened a browser window for the user to log in to ${workspace_id}. Sign in there — the window closes on its own once you land on the app.`;
  return { authPending: true, loginUrl: targetUrl, key: workspace_id, reason: reopened ? "reopened" : "opened", message };
}

// Await the outcome of an in-flight interactive login started by beginInteractiveAuth.
// Resolves to { outcome: "captured" | "abandoned" | "timeout" | "none", message? } and never throws.
// A "timeout" here only means THIS caller stopped waiting — the login window stays open (its own
// LOGIN_WAIT_MS deadline is untouched) so the user can still finish and a later call picks it up.
async function awaitInteractiveAuth(key, { timeoutMs = 180000 } = {}) {
  const h = _pendingAuth.get(key);
  if (!h) return { outcome: "none" };
  if (h.status === "done") return { outcome: h.outcome, message: h.message, accountName: h.accountName };
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ outcome: "timeout" }), timeoutMs); });
  const settled = h.settled.then(() => ({ outcome: h.outcome, message: h.message, accountName: h.accountName }));
  try { return await Promise.race([settled, timeout]); } finally { clearTimeout(timer); }
}

// Wait for every login window an authPending result opened (a group result carries one entry per
// missing app in `apps`; a single-session result is its own entry). Skips entries that never got a
// window (launch_failed) — there is nothing to wait for. Resolves to
// [{ key, id?, name?, outcome, message? }], one per entry, in order.
async function awaitAuthPending(result, { timeoutMs } = {}) {
  const entries = Array.isArray(result.apps) ? result.apps : [result];
  return Promise.all(entries.map(async (e) => ({
    key: e.key, id: e.id, name: e.name || e.key,
    ...(e.reason === "launch_failed"
      ? { outcome: "launch_failed", message: e.message }
      : await awaitInteractiveAuth(e.key, { timeoutMs })),
  })));
}

// One plain word for a login's state, for get_execution_status: waiting | signed_in | closed | failed.
// No handle at all means the sign-in tab never opened.
function authAppStatus(key) {
  const h = _pendingAuth.get(key);
  if (!h) return "failed";
  if (h.status !== "done") return "waiting";
  return h.outcome === "captured" ? "signed_in" : "closed";
}

// One honest sentence for whatever is still unsigned after awaitAuthPending — names the real state
// (window still open vs closed vs never launched) instead of claiming a window "just opened".
function describeAuthWait(waited) {
  const pending = waited.filter((w) => w.outcome !== "captured");
  if (pending.length === 0) return "";
  const launch = pending.find((w) => w.outcome === "launch_failed");
  if (launch) return launch.message;
  const names = pending.map((w) => w.name).join(", ");
  const closed = pending.filter((w) => w.outcome === "abandoned" || w.outcome === "none");
  if (closed.length === pending.length) {
    return `The sign-in window for ${names} was closed before sign-in finished. Call authenticate (or run the skill again) to get a new one.`;
  }
  return `Still waiting for sign-in to ${names} — the window is still open. Finish signing in there, then call authenticate or run the skill again.`;
}

module.exports = { beginInteractiveAuth, awaitInteractiveAuth, awaitAuthPending, describeAuthWait, authAppStatus, _pendingAuth };
