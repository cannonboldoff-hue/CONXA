"use strict";
// What this process runs with, read once at load: the data folders, versions, the install id, recovery tiers and time limits.
// Loading it also lowers the process priority, so server.js loads it first.

const path = require("path");
const fs = require("fs");
const hostBridge = require("../host_bridge");
const { loadInstallId } = require("../install_identity");

// ─── 1. Resolve CONXA_DIR (install, read-only) and CONXA_DATA_DIR (user-writable) ─
// env.js is the single source of truth for dev/prod path roots. Under the host exe,
// bootstrap.js ran env.apply() before loading this file, so process.env already holds
// the resolved values and the || fallbacks never fire; they exist for standalone dev
// mode (`node server.js`), where resolve() re-derives the same per-env defaults.
const _envInfo       = hostBridge.env();
const CONXA_DIR      = process.env.CONXA_DIR || _envInfo.conxaDir;
const CONXA_DATA_DIR = process.env.CONXA_DATA_DIR || _envInfo.dataDir;

const SKILL_PACKS_DIR = path.join(CONXA_DIR, "skill-packs");
const CACHE_DIR       = path.join(CONXA_DATA_DIR, "cache");
const SESSIONS_DIR    = path.join(CACHE_DIR, "sessions");
const LOG_FILE        = path.join(CONXA_DATA_DIR, "logs", "runtime.log");
const RUNTIME_VERSION = hostBridge.runtimeVersion(process.env.CONXA_DEV_RUNTIME_VERSION);
// scripts/build-runtime-local.ps1 and the checked-in package.json both stamp
// unreleased builds as "0.0.0-local.<timestamp>" / "0.0.0-dev" — there is no
// real release number to compare against, so required_runtime gates (which
// assume a real semver floor like ">=1.0.3") are meaningless here and must
// not block local testing.
const IS_LOCAL_DEV_RUNTIME = RUNTIME_VERSION.startsWith("0.0.0-");
const INSTALL_ID      = loadInstallId(CONXA_DATA_DIR);
require("../runs/low_priority").lowerPriority(process.env);
// What this app layer can do beyond the base contract (its own version.json, written by CI). null when
// the file is absent (an unpackaged checkout): then nothing is gated.
const APP_CAPABILITIES = (() => {
  try {
    return new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "version.json"), "utf8")).capabilities || []);
  } catch (_) { return null; }
})();

// ─── Recovery tier ceiling ────────────────────────────────────────────────────
// The zero-token cascade (Tier 1 deterministic ladder + Tier 2 a11y/fallback) always
// runs inside recovery/cascade.js. Tiers 3 (LLM semantic) and 4 (vision) are agent-mediated: when the
// in-process cascade is exhausted the runtime hands a structured recovery request back to
// the MCP client (Claude), which reasons over the live DOM / screenshot and resumes with a
// corrected selector via `step_overrides`. That handoff only makes sense when an agent is
// actually in the loop.
//   • Default, every caller → ceiling 2: deterministic, no AI. A step that survives T1/T2 fails
//     honestly and the page stays on this computer.
//   • CONXA_MAX_RECOVERY_TIER=3|4 → the agent handoff, only for a caller that asks for it.
const { clampRecoveryTier, recoveryCeiling } = require("../recovery/recovery");
const MAX_RECOVERY_TIER = recoveryCeiling(process.env);
// Agent-mediated recovery (T3 semantic + T4 vision) is available only above the T2 ceiling.
const AGENT_RECOVERY_ENABLED = MAX_RECOVERY_TIER >= 3;

// PROD-3 "Strict Mode" — a skill pack may declare its own manifest.max_recovery_tier, but only
// ever to be MORE restrictive than this host: the effective ceiling for a run is always
// min(host ceiling, pack ceiling), never the reverse. A pack with no declared ceiling (older
// packs, or one that doesn't opt in) runs at the host's own ceiling, unchanged. Used only where a
// SPECIFIC run's behavior is decided (override application, park/resume, failure-response
// messaging) — status/registration endpoints intentionally keep reporting the host baseline
// (MAX_RECOVERY_TIER/AGENT_RECOVERY_ENABLED), since they answer "what can this host do," not
// "what was this one run capped at."
function _effectiveRecoveryTier(manifest) {
  const declared = manifest && manifest.max_recovery_tier;
  const tier = Number.isFinite(declared)
    ? Math.min(MAX_RECOVERY_TIER, clampRecoveryTier(declared, MAX_RECOVERY_TIER))
    : MAX_RECOVERY_TIER;
  return { maxRecoveryTier: tier, agentRecoveryEnabled: tier >= 3 };
}

// ─── Execution wall-clock budget ──────────────────────────────────────────────
// The MCP client (Claude Desktop) abandons a tools/call after its own request timeout (~240s
// observed: it sends notifications/cancelled at exactly +4 min) and then shows the user
// "No result received". Honouring that cancel (server/execute/tracking.js) stops a zombie run, but the SDK drops the
// response to an already-cancelled request, so the user still sees a 4-minute hang whenever a
// single execution out-runs the client budget — e.g. a step whose target never renders (bad
// input / empty search) burns minutes accumulating bounded recovery stages before failing.
// The cure is to never let an execution reach the client's deadline: we cap total wall-clock a
// safe margin below it, abort through the same cancelCheck path, and return an actionable failure
// the client still receives. Default 210s leaves ~30s for teardown + response transport under the
// 240s client timeout. Build Studio's fast successful runs never approach this.
const EXECUTION_DEADLINE_MS = Number(process.env.CONXA_EXECUTION_DEADLINE_MS) || 210000;

// When sign-in is missing, execute_skill does NOT wait for the human inside the MCP request (which
// the client abandons after 60-240s, far shorter than an MFA/SSO/CAPTCHA login can take). It returns
// at once and the run waits in the background — see _detachUntilSignedIn. Each sign-in tab has its
// own 10-minute deadline (browser/settings.js LOGIN_WAIT_MS) plus one reopen; this is the outer bound on the
// background wait for all of them.
const AUTH_DETACH_MAX_WAIT_MS = 25 * 60 * 1000;
// A Studio test waits this long, in the same call, for the person to sign in (`_sign_in_here`).
const SIGN_IN_HERE_MAX_WAIT_MS = Number(process.env.CONXA_SIGN_IN_HERE_MAX_WAIT_MS) || 10 * 60 * 1000;

const PARK_TTL_MS = Number(process.env.CONXA_RECOVERY_PARK_TTL_MS) || 180000;
// Proof of Done: a step whose work was still running when its call ran out of time is parked this long (15 min:
// a big upload is slow) so a later call can check on it. Nothing is repeated on the way back.
const PROOF_PARK_TTL_MS = Number(process.env.CONXA_PROOF_PARK_TTL_MS) || 900000;

const CONXA_API = process.env.CONXA_API_URL || "https://apis.conxa.in";

module.exports = { CONXA_DIR, CONXA_DATA_DIR, SKILL_PACKS_DIR, CACHE_DIR, SESSIONS_DIR, LOG_FILE, RUNTIME_VERSION, IS_LOCAL_DEV_RUNTIME, INSTALL_ID, APP_CAPABILITIES, MAX_RECOVERY_TIER, AGENT_RECOVERY_ENABLED, _effectiveRecoveryTier, EXECUTION_DEADLINE_MS, AUTH_DETACH_MAX_WAIT_MS, SIGN_IN_HERE_MAX_WAIT_MS, PARK_TTL_MS, PROOF_PARK_TTL_MS, CONXA_API };
