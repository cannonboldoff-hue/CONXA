"use strict";
// Where Playwright's Chromium is, and the reinstall started when its revision is missing. server.js calls both in order.

const path = require("path");
const fs = require("fs");
const os = require("os");
const { CONXA_DIR, CONXA_DATA_DIR } = require("./settings");

function setBrowsersPath() {
// ─── 2. Playwright browser path (MUST precede any playwright require) ─────────
// Respect a caller-supplied PLAYWRIGHT_BROWSERS_PATH (e.g. dev mode where CONXA_DIR
// points to a data dir that has no chromium/ subfolder).
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const primaryChromium = path.join(CONXA_DIR, "chromium");
  // The NSIS installer historically places Chromium under AppData\Local\Conxa\chromium
  // (independent of CONXA_DIR).  Fall back to that location on Windows when the
  // primary path doesn't exist — avoids "Executable doesn't exist" on existing installs.
  const winInstallerChromium = process.platform === "win32"
    ? path.join(os.homedir(), "AppData", "Local", "Conxa", "chromium")
    : null;
  // Last resort: Playwright's own default cache (where `npx playwright install` puts it), so a
  // machine that already has Chromium there doesn't fail with "Executable doesn't exist" just
  // because ~/.conxa/chromium was never created. Deliberately no auto-download here: clients that
  // borrow their own browser (Conxa Execute) never need Chromium at all.
  const playwrightDefault = process.platform === "win32" && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, "ms-playwright")
    : process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Caches", "ms-playwright")
      : null;
  process.env.PLAYWRIGHT_BROWSERS_PATH =
    fs.existsSync(primaryChromium) ? primaryChromium
      : (winInstallerChromium && fs.existsSync(winInstallerChromium)) ? winInstallerChromium
      : (playwrightDefault && fs.existsSync(playwrightDefault)) ? playwrightDefault
      : primaryChromium;
}
// Pass both dirs to browser/settings.js
process.env.CONXA_DIR      = CONXA_DIR;
process.env.CONXA_DATA_DIR = CONXA_DATA_DIR;
}

function checkChromiumRevision(cliArgs) {
// ─── 2b. Chromium revision preflight ──────────────────────────────────────────
// If a .revision marker exists but the corresponding chromium-<rev> directory is
// missing (e.g. a second installer brought a new runtime.exe with a different
// Playwright, but the installer skip-guard left the old revision on disk), spawn
// --install-playwright in the background to self-heal before the first skill run.
// Skip this check when we're already running --install-playwright to avoid
// spawning a duplicate install process.
if (!cliArgs.includes("--install-playwright")) {
  const _chromiumBase = path.join(CONXA_DIR, "chromium");
  const _revFile = path.join(_chromiumBase, ".revision");
  if (fs.existsSync(_revFile)) {
    const _expectedRev = fs.readFileSync(_revFile, "utf8").trim();
    if (_expectedRev && !fs.existsSync(path.join(_chromiumBase, _expectedRev))) {
      const { spawn } = require("child_process");
      const _child = spawn(process.execPath, ["--install-playwright"], {
        env: { ...process.env, CONXA_DIR, PLAYWRIGHT_BROWSERS_PATH: _chromiumBase, PKG_EXECPATH: "" }, // see scheduler_daemon.selfSpawnEnv
        stdio: "ignore",
        detached: true,
      });
      _child.unref();
      process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), level: "warn",
        msg: "chromium_revision_mismatch", expected: _expectedRev, action: "reinstalling_background" }) + "\n");
    }
  }
}
}

module.exports = { setBrowsersPath, checkChromiumRevision };
