"use strict";
// In-page: sign-in pages, stored sign-in state and account name.

// ── Login-completion signals (login_signals.js's page-side counterparts) ────────────────────────
// Self-contained for the same "in-page" reason as settleSignature/environmentSignature above: no
// closure over module scope, evaluated standalone once re-parsed in the page realm.

// Password-box lookout: does any frame currently show a password field? Same-origin iframes only
// — a cross-origin iframe throws on .contentDocument access by construction and is skipped, the
// same limitation every other page_scripts.js DOM probe already accepts for embedded content.
function passwordBoxProbe() {
  function hasPasswordField(root) {
    try { return !!root.querySelector('input[type="password"]'); } catch (_) { return false; }
  }
  if (hasPasswordField(document)) return true;
  var frames = document.querySelectorAll("iframe");
  for (var i = 0; i < frames.length; i++) {
    try {
      if (frames[i].contentDocument && hasPasswordField(frames[i].contentDocument)) return true;
    } catch (_) {}
  }
  return false;
}

// What the login wait (browser/login_watch.js) sees on one page: "sign_in" = a way to sign in is on screen; "app" = something to
// click and no such thing; "text" = words only; "empty" = not drawn yet. A page that builds itself with JavaScript
// has no password box at first, so "no box" alone never means signed in.
// A button's words alone ("Sign in with Google" to link an account) do not count on a page that also offers to sign out.
// shortcut: the sign-out must be on screen (one hidden in a closed menu is not seen: a signed-out page may hold a hidden
// one too); "I'm signed in" still ends such a wait.
// shortcut: button words are English only (password boxes and autocomplete hints are not); add words when a site needs it.
function signInViewProbe() {
  var LABEL = /^((log|sign)[ -]?(in|on)( (with|to|using) .{1,40})?|continue with (google|microsoft|apple|sso|email)|email me a ((sign[ -]?in|login) )?(link|code))$/i;
  var HINT = /(^|\s)(username|current-password|one-time-code|webauthn)(\s|$)/i;
  var NAME = /^(username|j_username|loginfmt|identifierid)$/i;
  var OUT = /^(log|sign)[ -]?(out|off)$/i;
  var clickable = false, signIn = false, signInButton = false, signOut = false;
  function walk(root) {
    var all = root.querySelectorAll("*");
    for (var i = 0; i < all.length && !signIn; i++) {
      var el = all[i];
      if (el.shadowRoot) walk(el.shadowRoot);
      var tag = el.tagName;
      var input = tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
      var button = tag === "BUTTON" || tag === "A" || el.getAttribute("role") === "button" || (tag === "INPUT" && /^(submit|button)$/i.test(el.type));
      if (!(input || button || tag === "IFRAME") || el.type === "hidden" || !el.getClientRects().length) continue;
      if (el.ownerDocument.defaultView.getComputedStyle(el).visibility === "hidden") continue;
      if (tag === "IFRAME") { try { if (el.contentDocument) walk(el.contentDocument); } catch (_) {} continue; }
      clickable = true;
      if (tag === "INPUT" && (el.type === "password" || HINT.test(el.getAttribute("autocomplete") || "") || NAME.test(el.name || el.id || ""))) signIn = true;
      if (!button) continue;
      var words = String(el.innerText || el.value || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      if (LABEL.test(words)) signInButton = true;
      if (OUT.test(words)) signOut = true;
    }
  }
  walk(document);
  if (signIn || (signInButton && !signOut)) return "sign_in";
  if (document.readyState !== "complete") return "empty";
  if (clickable) return "app";
  return document.body && (document.body.innerText || "").trim() ? "text" : "empty";
}

// Pause-sign lookout: the one rule for "this page is a code-entry sign-in step", shared with Build
// Studio — auth_learning.PROBE_SCRIPT embeds this function verbatim, and
// conxa-cloud/tests/test_sign_in_step_agreement.py runs both sides on
// runtime/test/fixtures/sign_in_step_cases.json. Structure only, never words, so every language
// reads the same: a shown autocomplete="one-time-code" field, or two or more shown one-character
// boxes. "Approve on your phone" / "choose an account" screens have no such shape; they are left to
// the judge/backup-agreement ladder (login_signals.js::looksPaused).
function pauseSignProbe() {
  function shown(el) { return el.getClientRects().length > 0; }
  var hasOneTimeCodeAutocomplete = Array.prototype.some.call(document.querySelectorAll('input[autocomplete="one-time-code"]'), shown);
  var otpLikeInputCount = Array.prototype.filter.call(document.querySelectorAll('input[maxlength="1"]'), function (el) {
    var type = (el.getAttribute("type") || "text").toLowerCase();
    return (type === "text" || type === "tel" || type === "number") && shown(el);
  }).length;
  return {
    otpLikeInputCount: otpLikeInputCount,
    hasOneTimeCodeAutocomplete: hasOneTimeCodeAutocomplete,
    signInStep: hasOneTimeCodeAutocomplete || otpLikeInputCount >= 2,
  };
}

// Tickets lookout, storage half — cookie names come from Playwright's own context.cookies() in
// Node; this supplies the other half (localStorage/sessionStorage key COUNTS only, never values or
// even key names, per the "secrets stay on the machine" rule).
function storageKeyCounts() {
  function countKeys(storage) {
    try { return storage.length; } catch (_) { return 0; }
  }
  return { localStorageKeys: countKeys(window.localStorage), sessionStorageKeys: countKeys(window.sessionStorage) };
}

// One page's own origin + localStorage, in Playwright storageState's `origins[]` entry shape —
// browser/session_files.js::_captureState reads a host-owned (Conxa Execute) context page by page with this.
function originStorage() {
  const localStorage = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const name = window.localStorage.key(i);
      localStorage.push({ name, value: window.localStorage.getItem(name) });
    }
  } catch (_) {}
  return { origin: location.origin, localStorage };
}

// AUTH-8 — "Signed in as ___". Unlike every probe above, this one is DELIBERATELY text-reading:
// the whole point is to surface the actual account name as a positive confirmation, best-effort
// and never blocking (see browser/signed_in.js's call site — a miss is silent, never a warning). Looks for
// a short (2-60 char) label on or near a marker that plausibly identifies an account/profile
// control, never a value with no such marker nearby (avoids grabbing arbitrary page headings).
function accountNameProbe() {
  var MARKER_SEL =
    '[aria-label*="account" i], [aria-label*="profile" i], [aria-label*="user menu" i], ' +
    '[data-testid*="account" i], [data-testid*="profile" i], [data-testid*="avatar" i], ' +
    'header [role="button"], nav [role="button"], [role="banner"] [role="button"]';
  function shortLabel(s) {
    var t = (s || "").trim().replace(/\s+/g, " ");
    return t.length >= 2 && t.length <= 60 ? t : "";
  }
  var candidates = document.querySelectorAll(MARKER_SEL);
  for (var i = 0; i < candidates.length; i++) {
    var el = candidates[i];
    var direct = shortLabel(el.getAttribute("aria-label")) || shortLabel(el.textContent);
    if (direct) return direct;
    var img = el.querySelector && el.querySelector("img[alt]");
    if (img) {
      var alt = shortLabel(img.getAttribute("alt"));
      if (alt) return alt;
    }
  }
  return "";
}

// Learned auth definitions (P0: Application Authentication Recording) — the interactive-marker
// half of an auth_learning observation (see conxa_compile/sign_in/auth_learning.py's PROBE_SCRIPT and
// its module docstring). Role+name pairs only, capped and deduped, same shape both Studio (at
// learn time) and the runtime (at evaluate time) gather — kept in sync by hand, not by sharing
// code across languages, since this one has to be re-parsed standalone in the page realm.
function authDefinitionMarkersProbe() {
  var markers = [];
  var seen = {};
  var els = document.querySelectorAll('button, a, [role="button"], [role="menuitem"]');
  for (var i = 0; i < els.length && markers.length < 100; i++) {
    var el = els[i];
    if (el.closest('footer, [role="contentinfo"]')) continue; // AUTH-22: keep in sync with PROBE_SCRIPT
    var name = (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 60);
    if (!name) continue;
    var role = el.getAttribute("role") || el.tagName.toLowerCase();
    var key = role + "|" + name;
    if (seen[key]) continue;
    seen[key] = true;
    markers.push({ role: role, name: name });
  }
  return markers;
}

function seedLocalStorage(entries) {
  for (const { name, value } of entries) {
    try { window.localStorage.setItem(name, value); } catch (_) {}
  }
}

module.exports = {
  passwordBoxProbe,
  signInViewProbe,
  pauseSignProbe,
  storageKeyCounts,
  originStorage,
  accountNameProbe,
  authDefinitionMarkersProbe,
  seedLocalStorage,
};
