// Pilot S1 (E1): download AMFI's Complete NAV Report. Dev rehearsal only. Usage: node S1.mjs <cdpPort> [--runs-only]
// The check byte-compares the saved file with a direct download of the same file taken right after the run.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCase, download, sha256, sleep, fail } from "../easy/lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PAGE = "www.amfiindia.com/net-asset-value/nav-download";
const FILE = "https://portal.amfiindia.com/spages/NAVAll.txt";
const log = path.join(os.tmpdir(), `qa-pg-s1-focus-${Date.now()}.log`);
let other;

await runCase({
  id: "S1",
  title: "AMFI NAV file",
  prefix: "QA-PG",
  stateFile: path.join(here, "state.json"),
  runs: 1,
  choices: [/^The newest/i, /^Always/i, /same (place|one|thing) every time/i, /^No, always/i, /^No, that only happened once/i, /^No, just/i, /^Stop\b/i],
  vary: [],
  proof: "Scheme Code",
  async record(app) {
    await app.address(PAGE);
    const page = app.recPage();
    const shown = (l) => l.locator("visible=true").first();
    // The wrong click: the other tab, then back.
    await app.realClick(shown(page.getByRole("button", { name: "Latest NAV" })));
    await app.realClick(shown(page.getByRole("button", { name: "Download NAV" })));
    await app.realClick(shown(page.getByRole("link", { name: "Complete NAV Report" })));
    await sleep(8000);
    console.log(`  recording pages: ${app.browser.contexts().flatMap((c) => c.pages()).filter((p) => p !== app.studio).map((p) => p.url()).join(" | ")}`);
    console.log(`  recording card:\n${await app.text()}`);
  },
  async beforeRun() {
    other = spawn("powershell", ["-NoProfile", "-STA", "-File", path.join(here, "other-app.ps1"), log], { stdio: "ignore", windowsHide: true });
    for (let i = 0; i < 40 && !(fs.existsSync(log) && fs.readFileSync(log, "utf8").includes("READY")); i++) await sleep(500);
  },
  async check(entry, added) {
    other?.kill();
    console.log(`  other-app log (${log}):\n${fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "none"}`);
    console.log(`  run message: ${entry.message}`);
    const live = (await download(FILE)).body;
    if (added.length !== 1) fail(`the run saved ${added.length} files (${added.join(", ")}), not 1`);
    const got = fs.readFileSync(added[0]);
    console.log(`  saved ${added[0]}: ${got.length} bytes sha256 ${sha256(got)}\n  direct ${FILE}: ${live.length} bytes sha256 ${sha256(live)}`);
    if (!got.equals(live)) fail("the saved file differs from the direct download");
  },
  async cleanup() { other?.kill(); },
});
