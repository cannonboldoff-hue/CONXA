"use strict";
// The session files: loading, migrating and saving them (owns the migration map and the auth cache).

const fs = require("fs");
const path = require("path");
const hostBrowser = require("../host_browser");
const sessionBucket = require("../sign_in/session_bucket");
const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const loginSignals = require("../sign_in/login_signals");
const { SESSIONS_DIR } = require("./settings");
const { _rejectReasonForProtectedUrl } = require("./sites");
const { _appKey } = require("./groups");
const { mergeStorageStates } = require("./saved_state");

const authCache = require("../sign_in/auth_cache")(SESSIONS_DIR);
const { AUTH_VALIDATION_TTL_MS, readValidationCache: _readValidationCache, writeValidationCache: _writeValidationCache, readLanding: _readLanding } = authCache;

function _mtimeOrZero(p) {
  try { return fs.statSync(p).mtimeMs; } catch (_) { return 0; }
}

// Stores only the origin — a navigation hint only needs "which site", not a specific path that
// risks going stale as the app's own routes change. Refuses to learn anything still login-shaped
// (loginSignals.looksLikeLoginAnswer) — that's never "the app", it's a hop through it.
function _writeLanding(key, url) {
  if (!url || _rejectReasonForProtectedUrl(url)) return;
  try {
    if (loginSignals.looksLikeLoginAnswer({ url, hasPasswordBox: false })) return;
    authCache.writeLanding(key, `${new URL(url).origin}/`);
  } catch (_) {}
}
// success_url (explicit) beats the learned landing address (observed) beats login_url (the only
// thing guaranteed to exist) — a navigation hint only, see the comment above. Sign-in detection
// never calls this.
function _protectedUrlOf(app, key) {
  return app.success_url || _readLanding(key) || app.login_url;
}

// Resolve a session for `key` (a bare workspace_id, or `${workspace_id}__${appId}` for a
// group app) WITHOUT launching a browser, preferring whichever of the encrypted/raw files
// was written most recently — not always the encrypted file. A raw file newer than the
// encrypted one means something other than this runtime process wrote a fresher session
// since the encrypted file was last produced (Build Studio's _stage_runtime_auth
// re-staging a freshly re-authenticated group app, or a save that fell back to
// saveRawSession) — reading the encrypted file unconditionally in that case serves a
// stale, already-expired session until the next process restart runs
// auth_manager.reencryptPlaintextSessions. A winning raw file is promoted into the
// encrypted one on the spot (same steps the startup sweep runs), so this is a one-time
// cost paid only by the first read after a fresh raw write, not every call. Returns the
// session's file path too so callers can key mtime-sensitive caches on it.
async function _loadSessionForKey(appOrFileKey, authManager, logFn) {
  const key = sessionBucket.fileKeyOf(appOrFileKey); // an app's key reads its bucket's file
  const encPath = path.join(SESSIONS_DIR, `${key}_state.json`);
  const rawPath = path.join(SESSIONS_DIR, `${key}_raw_state.json`);
  let encMtime = _mtimeOrZero(encPath);
  let rawMtime = _mtimeOrZero(rawPath);
  if (encMtime === 0 && rawMtime === 0 && key.endsWith("__chat") && sessionBucket.isBucketFileKey(key)) {
    await _migrateLegacySessions(key, authManager, logFn);
    encMtime = _mtimeOrZero(encPath);
    rawMtime = _mtimeOrZero(rawPath);
  }

  if (rawMtime > 0 && rawMtime > encMtime) {
    let stored = null;
    try { stored = JSON.parse(fs.readFileSync(rawPath, "utf8")); } catch (_) {}
    if (stored) {
      if (authManager) {
        try {
          const token = await authManager.getSessionKey(key, logFn);
          if (authManager.saveEncryptedSession(key, stored, token, SESSIONS_DIR, logFn)) {
            fs.unlinkSync(rawPath);
            return { stored, sessionPath: encPath };
          }
        } catch (_) {}
      }
      return { stored, sessionPath: rawPath };
    }
  }

  if (encMtime > 0 && authManager) {
    try {
      const token = await authManager.getSessionKey(key, logFn);
      if (token) {
        const stored = authManager.loadDecryptedSession(key, token, SESSIONS_DIR);
        if (stored) return { stored, sessionPath: encPath };
      }
    } catch (_) {}
  }

  if (rawMtime > 0) {
    try {
      const stored = JSON.parse(fs.readFileSync(rawPath, "utf8"));
      return { stored, sessionPath: rawPath };
    } catch (_) {}
  }

  return { stored: null, sessionPath: null };
}

// One-time move from one saved sign-in per app (`ws__app_state.json`) into the chat bucket: merge them, newest
// first, save the bucket, and delete the old files only once the bucket reads back. Builder sign-ins are never
// migrated (Build Studio stages them). Concurrent first loads share one move.
const _migrations = new Map();
function _migrateLegacySessions(bucketKey, authManager, logFn) {
  if (!_migrations.has(bucketKey)) {
    _migrations.set(bucketKey, _doMigrateLegacySessions(bucketKey, authManager, logFn)
      .catch((e) => { if (logFn) logFn("warn", "session_bucket_migrate_failed", { error: e && e.message }); })
      .finally(() => _migrations.delete(bucketKey)));
  }
  return _migrations.get(bucketKey);
}

async function _doMigrateLegacySessions(bucketKey, authManager, logFn) {
  const prefix = `${bucketKey.slice(0, -"__chat".length)}__`;
  let names;
  try { names = fs.readdirSync(SESSIONS_DIR); } catch (_) { return; }
  const legacyKeys = new Set();
  for (const name of names) {
    const m = /^(.+?)(?:_raw)?_state\.json$/.exec(name);
    if (!m || !m[1].startsWith(prefix)) continue;
    const rest = m[1].slice(prefix.length);
    if (rest && rest !== "chat" && rest !== "builder") legacyKeys.add(m[1]);
  }
  if (legacyKeys.size === 0) return;
  const found = [];
  for (const legacyKey of legacyKeys) {
    const { stored, sessionPath } = await _loadSessionForKey(legacyKey, authManager, logFn);
    if (stored) found.push({ stored, mtime: _mtimeOrZero(sessionPath) });
  }
  if (found.length === 0) return;
  found.sort((a, b) => b.mtime - a.mtime);
  await _persistSession(bucketKey, mergeStorageStates(found.map((f) => f.stored)), authManager, SESSIONS_DIR, logFn);
  const { stored: back } = await _loadSessionForKey(bucketKey, authManager, logFn);
  if (!back) return; // the bucket did not save: keep the old files
  for (const legacyKey of legacyKeys) {
    for (const suffix of ["_state.json", "_raw_state.json"]) {
      try { fs.unlinkSync(path.join(SESSIONS_DIR, `${legacyKey}${suffix}`)); } catch (_) {}
    }
  }
  if (logFn) logFn("info", "session_bucket_migrated", { bucket: "chat", apps: legacyKeys.size });
}

// Thin per-app wrapper over _loadSessionForKey — kept as its own name since
// getGroupAuthContext's caller comments and tests refer to "loading a group app session".
async function _loadGroupAppSession(workspace_id, app, authManager, logFn, bucket) {
  return _loadSessionForKey(_appKey(workspace_id, app, bucket), authManager, logFn);
}

async function _persistSession(appOrFileKey, state, authManager, sessionsDir, logFn) {
  // An app's key saves into its bucket's file. `state` is the whole context's snapshot (refreshAppState over what
  // the bucket already held), so the bucket's other apps stay in it.
  const workspace_id = sessionBucket.fileKeyOf(appOrFileKey);
  if (authManager) {
    try {
      const sessionKey = await authManager.getSessionKey(workspace_id, logFn);
      const encrypted = authManager.saveEncryptedSession(workspace_id, state, sessionKey, sessionsDir, logFn);
      if (!encrypted) authManager.saveRawSession(workspace_id, state, sessionsDir, logFn);
    } catch (_) {
      authManager.saveRawSession(workspace_id, state, sessionsDir, logFn);
    }
  } else {
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.writeFileSync(path.join(sessionsDir, `${workspace_id}_raw_state.json`), JSON.stringify(state, null, 2), { mode: 0o600 });
  }
}

// The signed-in state of a login context, in storageState shape. A host-owned (Conxa Execute)
// context can't use context.storageState(): for every origin visited by a page that has since
// closed (the judge's probe tabs, an identity provider's redirect hops) Playwright opens a hidden
// page to read its localStorage, and Electron's CDP can't create one (host_browser.js header) —
// it threw, the sign-in was never saved, and the run never started (AUTH-20). And context.cookies()
// reads Electron's default session, not the run's own partition, so it came back empty (AUTH-21).
// So: cookies through a CDP session on one of this login's own pages (hostBrowser.pageCookies),
// localStorage from those same pages — never context.pages(), which also holds other runs' views
// and Execute's own UI.
// ponytail: localStorage only from this login's still-open pages — an app that keeps its login in
// localStorage of an origin whose page already closed loses it; open a background tab per origin
// (hostBrowser.openTab) if one ever needs that.
async function _captureState(context, hostOwned, pages = []) {
  if (!hostOwned) return context.storageState();
  const live = pages.filter((p) => { try { return !p.isClosed(); } catch (_) { return false; } });
  if (!live.length) throw new Error("no open page of this sign-in left to read it from");
  const origins = new Map();
  for (const p of live) {
    try {
      const o = await evalOn(p, pageScripts.originStorage, undefined, 2000);
      if (o && o !== EVAL_TIMED_OUT && o.origin && o.origin !== "null" && o.localStorage.length) origins.set(o.origin, o);
    } catch (_) {}
  }
  return { cookies: await hostBrowser.pageCookies(live[0]), origins: [...origins.values()] };
}

module.exports = {
  AUTH_VALIDATION_TTL_MS,
  _captureState,
  _writeLanding,
  _persistSession,
  _loadSessionForKey,
  _writeValidationCache,
  _loadGroupAppSession,
  authCache,
  _readValidationCache,
  _mtimeOrZero,
  _protectedUrlOf,
  _readLanding,
};
