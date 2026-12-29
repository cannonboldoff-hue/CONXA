"use strict";
// Merging saved sign-in states and refreshing an app's state from a live page.

const { _hostOf, _domainBelongsToHost } = require("./sites");

// ─── Multi-app group auth ─────────────────────────────────────────────────
// A computer keeps two sign-in buckets per workspace (session_bucket.js), each one storageState holding every
// app's cookies; auth_manager.js's save/load functions take the file key as their first argument. Merging
// storageStates (a bucket with a staged copy, a sibling's) lets a single Chromium context stay signed
// in to every app the group's workflows need. Python twin:
// packages/conxa-core/conxa_core/storage/storage_state.py::merge_storage_states.
function mergeStorageStates(states) {
  const cookies = [];
  const seenCookies = new Set();
  const originsByUrl = new Map();

  for (const state of states) {
    if (!state) continue;
    for (const cookie of state.cookies || []) {
      const key = `${cookie.name}|${cookie.domain}|${cookie.path}`;
      if (seenCookies.has(key)) continue;
      seenCookies.add(key);
      cookies.push(cookie);
    }
    for (const origin of state.origins || []) {
      if (!origin.origin) continue;
      const existing = originsByUrl.get(origin.origin);
      if (!existing) {
        originsByUrl.set(origin.origin, { origin: origin.origin, localStorage: [...(origin.localStorage || [])] });
        continue;
      }
      const merged = new Map(existing.localStorage.map((item) => [item.name, item]));
      for (const item of origin.localStorage || []) merged.set(item.name, item);
      existing.localStorage = [...merged.values()];
    }
  }

  return { cookies, origins: [...originsByUrl.values()] };
}

// "Confirmed by you" arrives with the pack, from whoever built it. It stands only for a sign-in this computer's
// bucket holds: with no cookie of the app's website here, nobody has signed in to it here.
function _vouched(app, stored) {
  if (app.person_confirmed !== true) return false;
  const hosts = app.site ? [app.site] : [_hostOf(app.login_url), _hostOf(app.success_url)].filter(Boolean);
  return ((stored && stored.cookies) || []).some((c) => hosts.some((h) => _domainBelongsToHost(c.domain, h)));
}

// A storageState without the cookies and origins that belong to `hosts` (a forced sign-in starts that app signed out).
function _withoutHosts(stored, hosts) {
  const on = (domain) => hosts.some((h) => _domainBelongsToHost(domain, h));
  return {
    ...stored,
    cookies: (stored.cookies || []).filter((c) => !on(c.domain)),
    origins: (stored.origins || []).filter((o) => !on(_hostOf(o.origin))),
  };
}

// Slice ONE app's storageState out of a shared-context snapshot. Logins land in the same context
// the workflow runs in, so it holds every app's cookies at once; writing it whole into each app's
// file would let a stale sibling copy shadow a fresh login on the next merge (mergeStorageStates
// keeps the FIRST cookie seen per name|domain|path). Owned = domains/origins `previous` already
// had, plus anything on `hosts` (the app's login/success hosts) — the fallback is what makes an
// app's very first login attributable, when there is no previous file. Anything else is dropped —
// unless `claimedElsewhere` (the OTHER group apps' hosts) is given, in which case a cookie no app
// claims (an SSO identity provider's, say) is kept too: the old separate login window saved it, and
// it is what makes the next re-login one click. Python twin:
// packages/conxa-core/conxa_core/storage/storage_state.py::refresh_app_state (no `hosts` there).
function refreshAppState(previous, current, hosts = [], claimedElsewhere = null) {
  const ownedDomains = new Set(((previous && previous.cookies) || []).map((c) => c.domain));
  const ownedOrigins = new Set(((previous && previous.origins) || []).map((o) => o.origin));
  const on = (list, domain) => list.some((h) => _domainBelongsToHost(domain, h));
  const keep = (domain, owned) => owned || on(hosts, domain) || (claimedElsewhere !== null && !on(claimedElsewhere, domain));
  return {
    cookies: ((current && current.cookies) || []).filter((c) => keep(c.domain, ownedDomains.has(c.domain))),
    origins: ((current && current.origins) || []).filter((o) => keep(_hostOf(o.origin), ownedOrigins.has(o.origin))),
  };
}

module.exports = { mergeStorageStates, refreshAppState, _vouched, _withoutHosts };
