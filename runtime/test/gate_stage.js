"use strict";
// The throwaway install the packed-exe gates in test/e2e/ run against: the gate-skill pack, its saved sign-in and an
// app layer, laid out as <component>/<version>/ + `current` the way a real install is.

const fs = require("fs");
const os = require("os");
const path = require("path");

const RUNTIME_ROOT = path.join(__dirname, "..");
const FIXTURE_DIR = path.join(__dirname, "gate-skill");
const SKILL_PACK_SRC = path.join(FIXTURE_DIR, "skill-pack");
const GATE_VERSION = "v0.0.0-gate";

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

// Every updateable component is laid out as <componentDir>/<version>/ + a `current`
// directory junction pointing at it (see runtime/version_manager.js). Mirror that here
// so the gate exercises the exact resolution path bootstrap.js/skill_loader.js use in
// production, not a flat stand-in.
function activateVersion(componentDir, versionName, populate) {
  const versionDir = path.join(componentDir, versionName);
  fs.mkdirSync(versionDir, { recursive: true });
  populate(versionDir);
  if (!fs.existsSync(path.join(versionDir, "version.json"))) {
    fs.writeFileSync(path.join(versionDir, "version.json"), JSON.stringify({ version: versionName }));
  }
  const currentLink = path.join(componentDir, "current");
  try { fs.unlinkSync(currentLink); } catch (_) {}
  fs.symlinkSync(versionDir, currentLink, process.platform === "win32" ? "junction" : "dir");
}

// appSrc: the app layer to load; without one, the current runtime source.
// execution: the steps gate-skill runs instead of its own, with no app to sign in to.
function stageGate({ appSrc = null, execution = null } = {}) {
  // A named layer that is not there must never pass as a test of the source (RT-24).
  if (appSrc && !fs.existsSync(path.join(appSrc, "server.js"))) {
    console.error(`[gate] no app layer in ${path.resolve(appSrc)}`);
    process.exit(2);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-gate-"));
  const conxaDir = path.join(tmp, ".conxa");
  const dataDir = path.join(tmp, "data");
  fs.mkdirSync(path.join(dataDir, "logs"), { recursive: true });

  // The saved sign-in, where the runtime keeps one per group app.
  copyDir(path.join(FIXTURE_DIR, "sessions"), path.join(dataDir, "cache", "sessions"));

  // skill-packs/<workspace_id>/pack.json stays flat; each skill under it becomes its own
  // versioned component: skill-packs/<workspace_id>/<group_id>/<slug>/<version>/ + current.
  // pack.json's skill_groups names the group folder, as a synced pack does.
  const skillPacksDir = path.join(conxaDir, "skill-packs");
  for (const workspace_id of fs.readdirSync(SKILL_PACK_SRC)) {
    const workspaceSrc = path.join(SKILL_PACK_SRC, workspace_id);
    const workspaceDst = path.join(skillPacksDir, workspace_id);
    fs.mkdirSync(workspaceDst, { recursive: true });
    const skillGroups = JSON.parse(fs.readFileSync(path.join(workspaceSrc, "pack.json"), "utf8")).skill_groups;
    for (const e of fs.readdirSync(workspaceSrc, { withFileTypes: true })) {
      if (!e.isDirectory()) { fs.copyFileSync(path.join(workspaceSrc, e.name), path.join(workspaceDst, e.name)); continue; }
      const slug = e.name;
      activateVersion(path.join(workspaceDst, skillGroups[slug], slug), GATE_VERSION, (versionDir) => copyDir(path.join(workspaceSrc, slug), versionDir));
    }
  }
  const packPath = path.join(skillPacksDir, "gate", "pack.json");
  if (execution) {
    fs.writeFileSync(path.join(skillPacksDir, "gate", "gate_group", "gate-skill", "current", "execution.json"), JSON.stringify(execution, null, 2));
    const pack = JSON.parse(fs.readFileSync(packPath, "utf8"));
    for (const g of pack.groups) g.apps = [];
    fs.writeFileSync(packPath, JSON.stringify(pack, null, 2));
  }

  // The app layer the host loads from disk (CONXA_DIR/conxa-app/current/server.js).
  activateVersion(path.join(conxaDir, "conxa-app"), GATE_VERSION, (versionDir) => {
    if (appSrc) {
      copyDir(appSrc, versionDir);
    } else {
      // Default: current runtime source as the app layer (host gate tests host vs HEAD).
      // File list comes from app-layer-files.json — the same single source of truth
      // build-runtime-app.yml and build-app-local.ps1 consume, so the gate always
      // stages exactly what ships. bootstrap/min_host_gate are exe-side extras the
      // gate stages alongside for a realistic flat layout.
      const appManifest = JSON.parse(fs.readFileSync(path.join(RUNTIME_ROOT, "app-layer-files.json"), "utf8"));
      const APP_FILES = [
        ...appManifest.files.map((f) => `app/${f.name}`),
        "host/bootstrap.js", "host/min_host_gate.js",
      ];
      for (const f of APP_FILES) {
        const dest = path.join(versionDir, f.replace(/^(app|host)\//, "")); // keeps app/run/x.js in run/
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(RUNTIME_ROOT, f), dest);
      }
    }
    if (!fs.existsSync(path.join(versionDir, "version.json"))) {
      fs.writeFileSync(path.join(versionDir, "version.json"),
        JSON.stringify({ app_version: "app-vGATE", min_host: "host-v0.0.0", files: {} }));
    }
  });

  return { tmp, conxaDir, dataDir, packPath, cleanup: () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} } };
}

module.exports = { stageGate, FIXTURE_DIR };
