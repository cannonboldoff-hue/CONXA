"use strict";
// Address questions: sign-in addresses, hosts and domains, and where signing in starts.

const { ANY_RE, SIGN_IN_PAGE, SSO_HOP } = require("../sign_in/login_paths");

// Used only by _rejectReasonForProtectedUrl (an interactive-login *capture* sanity check — did the
// window get closed on an obvious login/auth page instead of a real app page?), never by sign-in
// DETECTION — that's the signed-out baseline compare (_signedOutBaseline / isSignedInAgainstBaseline).
// The sign-in words are shared with the live sign-in ladder and the recorder (login_paths.js).
function _looksLikeSignInAddress(url) {
  try {
    const u = new URL(url);
    // A sign-in host with a bare path ("https://login.example.com/") is a sign-in page too.
    const firstLabel = u.hostname.split(".")[0].toLowerCase();
    return ANY_RE.test(u.pathname) || [...SIGN_IN_PAGE, ...SSO_HOP].includes(firstLabel);
  } catch (_) {
    return false;
  }
}

// The navigable prefix of a success_url pattern — "https://drive.google.com/{}" is a matcher, not
// an address; goto() on it lands on /%7B%7D. Python twin: recorder/session_probe.py::_probe_group_sessions_sync (which navigates to login_url).
// Still used to pre-navigate a freshly authenticated run to a sensible starting page (server/execute/open_browser.js) —
// NOT for sign-in detection, which no longer needs success_url at all (see _signedOutBaseline).
function _successPrefix(app) {
  return String(app.success_url || "").split("{}", 1)[0];
}

// Where to send a login tab: always the app's own login_url. (Previously this special-cased
// cross-host sign-in — accounts.google.com fronting drive.google.com — by opening the app's
// success URL instead, on the theory that the provider's own return-to parameter would land the
// user somewhere a host-based check could see. That reasoning doesn't hold up: it required a
// hardcoded list of "which hosts are third-party providers" that was necessarily incomplete and,
// for GitHub, actively wrong — GitHub IS the app here, not a provider fronting one. Detection no
// longer depends on where the user ends up: it re-probes login_url itself, before vs. after, via
// the signed-out baseline compare — so opening login_url directly works uniformly for every app.)
function _loginEntryUrl(app) {
  return app.login_url;
}

// Does a cookie/origin `domain` (".salesforce.com" parent-scoped, or "login.salesforce.com"
// host-only) belong with `host`? Same site, or either side a dot-boundary subdomain of the other —
// bare endsWith would let "evilforce.com" match "force.com".
function _domainBelongsToHost(domain, host) {
  const d = String(domain || "").replace(/^\./, "").toLowerCase();
  const h = String(host || "").toLowerCase();
  return !!d && !!h && (d === h || h.endsWith("." + d) || d.endsWith("." + h));
}

// Is `host` an address of this app's website? `site` is written into the pack by the build (Public Suffix List, so
// gst.gov.in and incometax.gov.in stay apart); a pack built before it has none, and only the exact host counts.
function _onSite(app, host) {
  return !!app.site && (host === app.site || String(host).endsWith(`.${app.site}`));
}

// ─── Session management ───────────────────────────────────────────────────────

function _isBlankUrl(url) {
  const value = String(url || "").trim().toLowerCase();
  return !value || value === "about:blank" || value === "chrome://newtab/";
}

function _rejectReasonForProtectedUrl(url) {
  const value = String(url || "").trim();
  if (_isBlankUrl(value)) {
    return "No authenticated page URL was captured. Log in, navigate to the page where workflows should start, then close Chromium.";
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch (_) {
    return "The captured protected URL is not valid.";
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
    return "The captured protected URL must be an http or https page.";
  }
  if (_looksLikeSignInAddress(value)) {
    return "The final page still looks like a login/auth page. Navigate to the authenticated app page, then close Chromium.";
  }
  return "";
}

// Resolve which app died from a mid-execution auth failure and describe it clearly —
// but do NOT open a re-auth window here. Authentication is pre-flight only (see
// getGroupAuthContext in group_auth.js): a run that hits an auth failure mid-execution always fails
// immediately, full stop, and re-authentication happens on the user's NEXT attempt, via
// the normal pre-flight gate at the top of the next execute_skill call — which re-validates
// this exact app and opens its login window then. Opening a window right here, at the
// moment of failure (the previous behavior), interrupted an already-dead run instead of
// waiting for a fresh attempt, which is what made it a mid-run auto-login rather than a
// pre-flight one. Called from server/execute/run_skills.js on auth failure. Group-aware: picks the app whose
// success_url/login_url host matches the failing page's own URL (server/execute/run_skills.js passes the page
// that actually bounced to a login screen, not the manifest's start-app URL — a group
// pack's target_url is the app the workflow STARTS in, which is the wrong app when a
// sibling dies mid-run). Falls back to opts.fallbackUrl's host (manifest.target_url) if the
// primary hint matches nothing — e.g. an OAuth hop landed on a third-party host — before
// giving up to the legacy group.apps[0] guess. Falls back to the non-group single-session
// behavior when there's no group at all.
// Strips a leading "www." — used only for ATTRIBUTION (which configured app does this page
// belong to, for error messages and cookie-ownership splitting: captureReAuth, refreshAppState's
// `hosts`/`claimedElsewhere`), never for sign-in DETECTION any more (see _signedOutBaseline /
// isSignedInAgainstBaseline). A redirect between a bare and www.-prefixed hostname shouldn't make
// an app unrecognizable for either purpose.
function _hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch (_) { return ""; }
}

module.exports = { _hostOf, _domainBelongsToHost, _rejectReasonForProtectedUrl, _isBlankUrl, _loginEntryUrl, _onSite, _successPrefix };
