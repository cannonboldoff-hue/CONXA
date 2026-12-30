"use strict";
// Sign-in timings, read from the environment at load, and where sessions live on disk.

const path = require("path");
const loginSignals = require("../sign_in/login_signals");

// How often a pending sign-in is checked, how long after success we wait for post-login JS to write
// its tokens before capturing, and how long a closed login tab may still be followed by a success
// elsewhere before it counts as abandoned. Env-overridable so tests don't sit through the defaults.
const LOGIN_POLL_MS = Number(process.env.CONXA_LOGIN_POLL_MS) || 1500;
const LOGIN_CLOSE_GRACE_MS = Number(process.env.CONXA_LOGIN_CLOSE_GRACE_MS) || 3000;
// The backup rule's agreement window ("two or more lookouts for N seconds") and the point at
// which an inconclusive sign-in gets a diagnostic log line — see login_signals.js's ladder and
// docs/artifacts/login-desk.html's "Who do we believe?" section. LOGIN_HUMAN_PROMPT_MS has no UI
// to trigger yet (Phase 2 — an "I'm done signing in" control); until then it only marks when to
// log that a wait is taking unusually long, so a stuck sign-in is visible in diagnostics well
// before the LOGIN_WAIT_MS ceiling gives up on it.
const LOGIN_BACKUP_AGREE_MS = Number(process.env.CONXA_LOGIN_BACKUP_AGREE_MS) || loginSignals.DEFAULT_BACKUP_AGREE_MS;
// AUTH-6: has a UI trigger now (Conxa Execute's per-login-tab "Done" button, and the
// `conxa-runtime login-done <key>` CLI subcommand for every other client) — see
// _checkHumanOverride in login_watch.js. Still only logs `login_signal_inconclusive` on its own; the human
// override is a separate, explicit signal, not something this deadline triggers by itself.
const LOGIN_HUMAN_PROMPT_MS = Number(process.env.CONXA_LOGIN_HUMAN_PROMPT_MS) || 25000;
// Timekeeper: how often the ticket signature is resampled while waiting for calm, and the hard
// cap on how long it will wait for two consecutive samples to match before saving anyway (some
// sites never go fully quiet). Mirrors settle.js's own two-consecutive-matches shape, applied to
// a different signal (ticket names/counts, not DOM shape). The budget falls back to the OLD flat
// settle delay's env var — anyone already tuning CONXA_LOGIN_SETTLE_MS down for fast tests gets
// the same effect on the new calm-wait without having to touch it.
const LOGIN_TIMEKEEPER_POLL_MS = Number(process.env.CONXA_LOGIN_TIMEKEEPER_POLL_MS) || 500;
const LOGIN_TIMEKEEPER_BUDGET_MS =
  Number(process.env.CONXA_LOGIN_TIMEKEEPER_BUDGET_MS) || Number(process.env.CONXA_LOGIN_SETTLE_MS) || 5000;

// How long a verifying page load may take: the baseline fetch, the judge's re-ask and the prover's probe. A site that
// has not answered in this long is not going to settle a sign-in check; the person is waiting on every one of them.
const VERIFY_NAV_TIMEOUT_MS = Number(process.env.CONXA_VERIFY_NAV_TIMEOUT_MS) || 8000;

// env.js is authoritative (see server/settings.js note): process.env is already normalized
// under the host exe; the resolve() fallback only serves standalone dev mode.
const _envInfo       = global.__conxaEnv || require("../env").resolve();
const CONXA_DIR      = process.env.CONXA_DIR || _envInfo.conxaDir;
const CONXA_DATA_DIR = process.env.CONXA_DATA_DIR || _envInfo.dataDir;
const SESSIONS_DIR = path.join(CONXA_DATA_DIR, "cache", "sessions");

// How long a login window may sit open before it is given up on.
const LOGIN_WAIT_MS = 10 * 60 * 1000;

module.exports = {
  CONXA_DIR,
  SESSIONS_DIR,
  VERIFY_NAV_TIMEOUT_MS,
  LOGIN_POLL_MS,
  LOGIN_TIMEKEEPER_BUDGET_MS,
  LOGIN_TIMEKEEPER_POLL_MS,
  LOGIN_BACKUP_AGREE_MS,
  LOGIN_HUMAN_PROMPT_MS,
  LOGIN_WAIT_MS,
  LOGIN_CLOSE_GRACE_MS,
};
