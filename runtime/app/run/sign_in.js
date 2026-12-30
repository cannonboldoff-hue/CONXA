"use strict";
// Telling a sign-in wall from the recorded page, and the address checks around it.

const { countOn } = require("../page/page_eval");
const { SIGN_IN_PAGE_RE, SSO_HOP_RE, pathOf } = require("../sign_in/login_paths");
const { interpolate } = require("../interpolate");
const popupMemory = require("../popups/popup_memory");
const { asObject } = require("../step_utils");
const { popupInTheWay, asksToSignIn } = require("../popups/dismiss_patterns");
const { observeDialog } = require("./page_watch");

// Auth-failure detection — login redirect or session-expired page heuristics. A page that is a
// sign-in page by name (/login, /signin, /session-expired) is a failure on its own. A sign-in hop
// (/auth, /oauth2, /sso, /logout) is also an ordinary in-app page (/settings/auth), so it counts
// only with a second piece of evidence: a password box, or a sign-in title. The words are shared
// with the recorder and the sign-in ladder (login_paths.js).
const AUTH_FAILURE_TITLE_RE = /sign\s*in|log\s*in|session\s*expired|authentication\s*required/i;

// A skill can legitimately record a login page as an ordinary step — a demo app's /login form
// the workflow itself fills in. The heuristics above can't tell that apart from a session that
// died, and getting it wrong is expensive twice over: the step loses its whole Tier 1-4 recovery
// cascade (run/step/refusals.js short-circuits straight to stepFailure), and the user is told their saved
// sign-in expired for an app the failing step never touched. A URL the recording deliberately
// navigated to is not a redirect, so it is not a session expiry.
function _isRecordedUrl(steps, url) {
  if (!Array.isArray(steps) || !url) return false;
  const bare = (u) => String(u).split("#")[0].split("?")[0].replace(/\/$/, "");
  const live = bare(url);
  return steps.some((s) => s && s.type === "navigate" && s.url && bare(s.url) === live);
}

// The recording saw THIS step land here (its own url_pattern evidence, build.py: a click's navigation): a sign-in
// page or a "you are signed out" message at that address is the step's result ("Log out"), never a dead session.
// Scoped to the one step, so an earlier step that lands on sign-in is still a session that expired (WF-1 Leg B).
function landedAsRecorded(step, page) {
  let url = "";
  try { url = page.url(); } catch (_) { return false; }
  const checks = (step && step.validation && step.validation.assertions) || [];
  return checks.some((a) => {
    if (!a || a.type !== "url_pattern" || !a.target || String(a.target).startsWith("#")) return false;
    try { return new RegExp(a.target).test(url); } catch (_) { return false; }
  });
}

// True when the page is on a website no address in the plan names: a signed-out visitor bounced to a marketing site
// (mail.google.com to workspace.google.com) shows no sign-in path, title or password box. Whole hosts are compared.
function _onUnrecordedHost(steps, url) {
  const live = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(String(url || ""));
  if (!live) return false;
  const recorded = String(JSON.stringify(steps || []))
    .replace(/\\/g, "") // url_pattern targets are regular expressions, so their dots arrive escaped
    .match(/https?:\/\/(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?/gi);
  if (!recorded) return false;
  return !recorded.some((u) => u.replace(/^https?:\/\/(?:www\.)?/i, "").toLowerCase() === live[1].toLowerCase());
}

// Asked only about a run that has already failed at a step.
async function isAuthFailure(page, steps, step = null) {
  const url = page.url();
  if (_isRecordedUrl(steps, url)) return false;
  if (step && landedAsRecorded(step, page)) return false;
  // Another address alone is not enough (an app may move between its own hosts): the page must also offer a sign-in.
  if (_onUnrecordedHost(steps, url)) {
    try {
      if ((await countOn(page.locator('a:has-text("Sign in"), button:has-text("Sign in")'))) > 0) return true;
    } catch (_) {}
  }
  const pathname = pathOf(url);
  if (SIGN_IN_PAGE_RE.test(pathname)) return true;
  let titled = false;
  try {
    titled = AUTH_FAILURE_TITLE_RE.test(await page.title());
  } catch (_) {}
  if (titled) return true;
  const hop = SSO_HOP_RE.test(pathname);
  // Any other address ("/" showing a sign-in form after a bounce, WF-15 F1): a visible password box counts only
  // when no step of this plan types into one, so a workflow that signs in on its own is never read as expired.
  if (!hop && planTypesPassword(steps)) return false;
  try {
    if (!((await countOn(page.locator(hop ? "input[type=password]" : "input[type=password]:visible"))) > 0)) return false;
    // A popup's password box that approves one action (a payment) says nothing about the sign-in.
    const popup = hop ? null : await popupInTheWay(page, step || {}, {});
    return !(popup && popup.password && !asksToSignIn(popup));
  } catch (_) {
    return false; // can't tell: an address alone is not proof the session died
  }
}

// The popup asking the person to sign in again that stopped this step, or null. Not when the workflow signs in by itself,
// nor when the person answered this popup before (that answer is used instead).
async function signInPopup(ctx, state, steps, step, page) {
  if (planTypesPassword(steps)) return null;
  const popup = await popupInTheWay(page, step, state.inputs);
  if (!asksToSignIn(popup)) return null;
  return ctx.popupAnswers && popupMemory.match(ctx.popupAnswers, await observeDialog(page, ctx)) ? null : popup;
}

// The same address, its query (often the record) included. Only a slash at the end of the path makes no difference.
function sameAddress(a, b) {
  const whole = (u) => { const { origin, pathname, search, hash } = new URL(u); return origin + pathname.replace(/\/$/, "") + search + hash; };
  try { return whole(a) === whole(b); } catch (_) { return false; }
}

// After a sign-in on the login page, can the run open the stopped page's address again and go on at step `i`? Only when
// nothing before it did more than open that very address and look: a click or another address may have set something the
// site keeps for the old sign-in (the chosen client), and anything typed is gone.
function addressHoldsTheStep(steps, i, page, inputs) {
  return steps.slice(0, i).every((s) => ["wait", "wait_until", "scroll", "extract", "screenshot"].includes(s.type)
    || (s.type === "navigate" && sameAddress(interpolate(String(s.url || ""), inputs || {}), page.url())));
}

// Does any step of this plan (nested bodies included) act on a password box, as recorded?
function planTypesPassword(steps) {
  return (Array.isArray(steps) ? steps : []).some((s) => s && typeof s === "object" && (
    String(asObject(asObject(s.identity_bundle).fingerprint).input_type || "").toLowerCase() === "password"
    || planTypesPassword(s.steps) || planTypesPassword(s.for_each && s.for_each.steps)
    || planTypesPassword(s.branch && s.branch.steps)));
}

module.exports = {
  landedAsRecorded,
  isAuthFailure,
  signInPopup,
  sameAddress,
  addressHoldsTheStep,
};
