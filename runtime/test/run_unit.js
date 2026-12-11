"use strict";
// Runs the unit tests with their own home folder, so a test never writes lines into the real ~/.conxa/logs (BUG-10).
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const realHome = os.homedir();
const home = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-test-home-"));
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  CONXA_DIR: process.env.CONXA_DIR || path.join(home, ".conxa"),
  CONXA_DATA_DIR: process.env.CONXA_DATA_DIR || path.join(home, ".conxa", "data"),
};
// Playwright looks for its browsers under the home folder on Mac and Linux: keep pointing at the real ones.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && process.platform !== "win32") {
  env.PLAYWRIGHT_BROWSERS_PATH = path.join(realHome, process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");
}
const files = fs.readdirSync(path.join(__dirname, "unit")).filter((f) => f.endsWith(".js")).map((f) => path.join("test", "unit", f));
const run = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit", env, cwd: path.join(__dirname, "..") });
try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) {}
process.exit(run.status === null ? 1 : run.status);
