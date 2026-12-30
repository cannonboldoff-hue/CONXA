"use strict";
// Work done after connecting: the first sync, the runtime update check, the update gate and the start-up report.

const path = require("path");
const os = require("os");
const httpClient = require("../http_client");
const hostBridge = require("../host_bridge");
const semver = require("../host_bridge").hostRequire("semver");
const { installedSkillVersions } = require("../packs/installed_versions");
const { collectSyncErrors } = require("../packs/sync_errors");
const skillLoader = require("../packs/skill_loader");
const sync = require("../sync");
const authManager = require("../sign_in/auth_manager");
const { drainSpill } = require("../tracker");
const { CONXA_DIR, CONXA_DATA_DIR, SKILL_PACKS_DIR, CACHE_DIR, SESSIONS_DIR, RUNTIME_VERSION, IS_LOCAL_DEV_RUNTIME, INSTALL_ID, MAX_RECOVERY_TIER, CONXA_API } = require("./settings");
const { log } = require("./logger");
const { getSkillIndex, setSkillIndex } = require("./skill_index");
const { getServer } = require("./reenter");

// ─── 6. Execution state ────────────────────────────────────────────────────────
// Per-run state lives in runRegistry (RT-3) — no process-wide "the current execution" slot.

// Tracks whether the cold-start sync is complete so execute_skill can gate on it.
const syncState = {
  startedAt:  Date.now(),
  complete:   false,
  skillsDone: false,
  appDone:    false,
};

// ─── 9. Runtime self-update — unified signed manifest ────────────────────────
// One Ed25519-signed manifest.json (see runtime/manifest_manager.js) replaces the old
// two-endpoint _checkHostUpdate()/_checkAppUpdate() cold-start checks. Both host and
// app updates land in their own versioned directory (conxa-runtime/<version>/,
// conxa-app/<version>/) with a `current` junction flipped by version_manager.js —
// there is no .bak/.next staging or update.bat dance anymore.
//
// The conxa_app leg now runs pre-load, in bootstrap.js, before server.js is ever
// require()'d — so a pushed app update takes effect THIS launch instead of the next
// one. Only the conxa_runtime leg still runs here: this process IS the running host
// exe, so it can never replace itself — that update can only ever take effect on the
// next cold start, same as before.

const manifestManager = require("../manifest_manager");
const { shouldGate, recordLaunch } = require("./update_gate");

async function _checkForUpdates() {
  if (process.env.CONXA_SKIP_SELF_UPDATE === "1") return;
  await manifestManager.checkForUpdates({
    apiUrl: CONXA_API,
    conxaDir: CONXA_DIR,
    installId: INSTALL_ID,
    // Pull only this install's update channel — dev installs never see stable, and
    // deployed prod installs never see dev prereleases. Defaults to stable.
    channel: process.env.CONXA_UPDATE_CHANNEL || "stable",
    publicKeyB64: hostBridge.manifestPublicKey(),
    components: ["conxa_runtime"],
    // bootstrap.js's pre-load app-update check already fetched the manifest once this
    // launch (see global.__conxaManifest) — reuse it instead of fetching again.
    manifest: hostBridge.preloadedManifest(),
    log,
  });
}

// ─── 11. Async post-connect tasks ────────────────────────────────────────────
// execute_skill awaits this promise before running so it always sees fresh data.
// The promise always resolves (failures caught internally) — never hangs.
// Host version the `current` junction points at when it is newer than the exe running this
// process — an update was activated on disk but only a restart of whatever launched us picks
// it up. Null for local dev builds (0.0.0-* never matches a release) and for a rolled-back
// `current`. Armed once after startupSync so the answer can't change mid-session.
let updateGate = { staged: null, gated: false };
function _stagedHostVersion() {
  if (IS_LOCAL_DEV_RUNTIME) return null;
  try {
    const staged = hostBridge.versionManager().currentVersion(path.join(CONXA_DIR, "conxa-runtime"));
    return staged && semver.gt(semver.coerce(staged) || "0.0.0", semver.coerce(RUNTIME_VERSION) || "0.0.0") ? staged : null;
  } catch (_) { return null; }
}
function _armUpdateGate() {
  const staged = _stagedHostVersion();
  const strikes = recordLaunch(CONXA_DATA_DIR, staged);
  const gated = shouldGate({
    running: RUNTIME_VERSION, staged, strikes,
    skip: process.env.CONXA_SKIP_UPDATE_GATE === "1", isLocalDev: IS_LOCAL_DEV_RUNTIME,
    gt: (a, b) => semver.gt(semver.coerce(a) || "0.0.0", semver.coerce(b) || "0.0.0"),
  });
  updateGate = { staged, gated };
  if (staged) log("info", gated ? "update_gate_armed" : "update_gate_disarmed", { running: RUNTIME_VERSION, staged, strikes });
}

let startupSync;
function startStartupSync() {
startupSync = (async () => {
  try {
    await Promise.all([
      sync.syncSkillPacks(SKILL_PACKS_DIR, { timeoutMs: 4000, log: (m) => log("info", m) })
        .then(()  => { syncState.skillsDone = true; })
        .catch(() => { syncState.skillsDone = true; }),

      // One manifest fetch decides both host and app updates now, instead of two
      // separate unsigned endpoint checks. App-layer activation only affects the
      // *next* cold start (this process already has server.js in its module cache),
      // so it never blocks the execution gate any more than the old check did.
      _checkForUpdates()
        .then(()  => { syncState.appDone = true; })
        .catch(e  => { log("warn", "update_check_skipped", { reason: e.message }); syncState.appDone = true; }),

      // Re-encrypt any plaintext session files left by prior keytar failures (SG-11).
      authManager.reencryptPlaintextSessions(SESSIONS_DIR, authManager.getSessionKey, log)
        .catch(e => { log("warn", "plaintext_reencryption_sweep_failed", { reason: e.message }); }),

      // PROD-18: retry any evidence batches a prior process couldn't deliver (network down,
      // process killed mid-POST) before this process's own runs add fresh traffic.
      drainSpill((lvl, msg, extra) => log(lvl, msg, extra))
        .catch(e => { log("warn", "telemetry_spill_drain_failed", { reason: e.message }); }),
    ]);
  } finally {
    try { _armUpdateGate(); } catch (e) { log("warn", "update_gate_arm_failed", { reason: e.message }); }
    syncState.complete = true;
    setSkillIndex(skillLoader.loadSkillRegistry(SKILL_PACKS_DIR, CACHE_DIR));
    log("info", "sync_complete", { count: Object.keys(getSkillIndex()).length });
    getServer().sendToolListChanged().catch(() => {});
  }

  _phonehome().catch(() => {});
})();
}

function getUpdateGate() { return updateGate; }
function getStartupSync() { return startupSync; }

async function _phonehome() {
  const companies = [...new Set(Object.values(getSkillIndex()).map(s => s.workspace_id))];
  const body = JSON.stringify({
    runtime_version: RUNTIME_VERSION,
    companies,
    platform: process.platform,
    install_id: INSTALL_ID,
    // Added for the release system's Deployment view (docs/App-Flow.md) — optional
    // server-side, so an older cloud that doesn't know this field yet is unaffected.
    skill_versions: installedSkillVersions(getSkillIndex()),
    // Per-skill sync failures (checksum mismatch, download/activation error) —
    // lets the Deployment dashboard show "failed" instead of just "pending".
    sync_errors: collectSyncErrors(SKILL_PACKS_DIR),
    // Fleet-visibility fields (Machine Registry) — all optional server-side,
    // an older cloud that doesn't know them yet just ignores the extra keys.
    hostname: (() => { try { return os.hostname(); } catch (_) { return ""; } })(),
    username: (() => { try { return os.userInfo().username; } catch (_) { return ""; } })(),
    os_release: (() => { try { return os.release(); } catch (_) { return ""; } })(),
    os_arch: (() => { try { return os.arch(); } catch (_) { return ""; } })(),
    // Feature flags only, not a tool list — see docs/TRD.md Machine Registry note.
    capabilities: {
      max_recovery_tier: String(MAX_RECOVERY_TIER),
      update_channel: process.env.CONXA_UPDATE_CHANNEL || "stable",
    },
  });
  await new Promise((resolve) => {
    const req = httpClient.request(`${CONXA_API}/api/v1/telemetry/runtime-start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
    }, (res) => { res.resume(); resolve(); });
    req.on("error", resolve);
    req.setTimeout(5000, () => { req.destroy(); resolve(); });
    req.write(body);
    req.end();
  });
}

module.exports = { syncState, startStartupSync, getUpdateGate, getStartupSync };
