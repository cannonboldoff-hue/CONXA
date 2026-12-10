"use strict";
/**
 * cli_sync.js — `conxa-runtime.exe sync`, run by the Conxa app after it signs this computer
 * in, so the person's workflows are on disk before they are listed.
 *
 * Reuses the app layer's sync.js unchanged: an earlier, blocking call to it.
 */
const path = require("path");
// Same pure gate bootstrap's tryLoad uses — the sync path used to
// load app-layer code with NO version check (audit finding #2), so an app layer
// built for a newer host could execute against an old host during install.
const { evaluateAppLayer } = require("./min_host_gate");

async function run(CONXA_DIR, APP_ROOT, versionManager, hostVersion) {
  const skillPacksDir = path.join(CONXA_DIR, "skill-packs");
  const appDir = versionManager.resolveCurrent(APP_ROOT);
  if (!appDir) {
    process.stderr.write("[bootstrap] sync: no app layer staged — skipping sync\n");
    return;
  }

  // Enforce the same semver floor server.js's normal load path enforces.
  const _hostVersion = hostVersion
    || require("../package.json").host_version || "";
  const gate = evaluateAppLayer(appDir, _hostVersion, { quiet: true });
  if (!gate.loaded && gate.reason === "host-too-old") {
    process.stderr.write(gate.message.replace(
      "[bootstrap]",
      "[bootstrap] sync"
    ) + `[bootstrap] sync: skipping sync — first launch will self-update the host\n`);
    return;
  }

  let sync;
  try {
    sync = require(path.join(appDir, "sync.js"));
  } catch (e) {
    process.stderr.write(`[bootstrap] sync: app layer unusable (${e.message}) — skipping sync\n`);
    return;
  }

  try {
    // server.js's background startupSync budgets 4s because it never blocks
    // anything the user is watching. This call does, so it can afford real time for a large enterprise pack.
    await sync.syncSkillPacks(skillPacksDir, {
      timeoutMs: 5 * 60 * 1000,
      log: (m) => process.stdout.write(`${m}\n`),
      // Recovery artifacts are fetched on an unawaited background pass, and this process
      // exists to finish and exit — background work here would either hold the command
      // open or be killed halfway through. Nothing is lost: the artifacts are only read
      // when a step fails, and server.js's startup sync on first launch collects them.
      artifacts: false,
      // The app asks for this after a person signs in or presses "Sync now": skip the five-minute rest (UX-03).
      interactive: true,
    });
    process.stdout.write("[bootstrap] sync: skill sync complete\n");
  } catch (e) {
    // Never fail the command over this — server.js's normal startupSync on
    // first launch is the fallback safety net if this didn't finish.
    process.stderr.write(`[bootstrap] sync: sync failed (${e.message}) — will retry on first launch\n`);
  }
}

module.exports = { run };
