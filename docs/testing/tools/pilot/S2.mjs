// Pilot S2 (M1): BSE announcements for a company and date range, download the newest attachment. Dev rehearsal only.
// Usage: node S2.mjs <cdpPort> [--runs-only]     The check byte-compares each saved file with what BSE shows (bse.mjs).
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCase, sha256, sleep, fail } from "../easy/lib.mjs";
import { firstAttachment } from "./bse.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const INPUTS = [
  ["Reliance Industries", "01/11/2026", "30/11/2026"],
  ["Infosys", "01/12/2026", "15/12/2026"],
  ["Asian Paints", "01/12/2026", "20/12/2026"],
];
let other, log;

await runCase({
  id: "S2",
  title: "BSE announcements",
  prefix: "QA-PG",
  stateFile: path.join(here, "state.json"),
  runs: 3,
  // S2_KEEP=1: note a stopped run and go on to the next input (find every fault first).
  expectStop: () => !!process.env.S2_KEEP,
  choices: [/Always the first row/i, /Dates I give each time/i, /A range I give each time/i, /(a )?different (one|company|suggestion|announcement|file|date)?\s*(each|every) time/i, /(one|company|suggestion) (that )?(matches|containing|with) (what|the)/i, /^The newest/i, /first (one|result|row)/i, /Whichever .* matches/i, /^Different every time/i, /^Always/i, /same (place|one|thing) every time/i, /^No, always/i, /^No, that only happened once/i, /^No, just/i, /^Stop\b/i],
  vary: [/date|compan|security|wipro|\d{2}\/\d{2}\/\d{4}/i],
  proof: "Total No of Announcements",
  async record(app) {
    await app.address("www.bseindia.com/corporates/ann.html");
    const page = app.recPage();
    await page.locator("input#corporates-ann-from-date").waitFor({ timeout: 45000 });
    await app.realClick(page.getByRole("button", { name: "Reset", exact: true })); // the wrong click
    // Days are picked from the calendar: the page moves focus into it, so typing into the box loses the date.
    for (const [id, day] of [["from", "1"], ["to", "20"]]) {
      await app.realClick(page.locator(`input#corporates-ann-${id}-date`));
      await app.realClick(page.locator(`[aria-label$=" ${day} December, 2026"]`));
    }
    await app.realClick(page.locator("#smartSearchFeild"));
    await app.type("Wipr0"); // the typo, then corrected
    await app.key("{BACKSPACE}");
    await app.type("o");
    const option = page.locator("#SearchQuotediv2 #ulSearchQuote2 li").first();
    await option.waitFor({ timeout: 30000 });
    await app.realClick(option);
    await app.realClick(page.locator("input[value=Submit]"));
    await page.getByText(/Security Code:/).first().waitFor({ timeout: 30000 });
    await sleep(3000);
    await app.realClick(page.locator("a.tablebluelink[href$='.pdf']").first());
    await sleep(10000);
    console.log(`  recording pages: ${app.browser.contexts().flatMap((c) => c.pages()).filter((p) => p !== app.studio).map((p) => p.url()).join(" | ")}`);
    console.log(`  recording card:\n${await app.text()}`);
  },
  inputs(n) {
    const [company, from, to] = INPUTS[n - 1];
    // PG-07: the build may offer no date boxes; S2_DATES=1 types them when it does.
    const dates = process.env.S2_DATES ? [[/from/i, from], [/^\s*to\b|\bto date|end date/i, to]] : [];
    return [...dates, [/compan|security|name/i, company]];
  },
  async beforeRun(app, n) {
    log = path.join(os.tmpdir(), `qa-pg-s2-focus-${n}-${Date.now()}.log`);
    other = spawn("powershell", ["-NoProfile", "-STA", "-File", path.join(here, "other-app.ps1"), log], { stdio: "ignore", windowsHide: true });
    for (let i = 0; i < 40 && !(fs.existsSync(log) && fs.readFileSync(log, "utf8").includes("READY")); i++) await sleep(500);
  },
  async check(entry, added, values) {
    other?.kill();
    const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n") : [];
    console.log(`  other-app: ${lines.filter((l) => /READY|FOCUS|BACK/.test(l)).join(" ; ")} ; mouse moves ${lines.filter((l) => /MOUSE/.test(l)).length} (${log})`);
    console.log(`  run message: ${entry.message}`);
    const [company, from, to] = process.env.S2_DATES ? [values[2][1], values[0][1], values[1][1]] : [values[0][1], "01/12/2026", "20/12/2026"];
    const want = await firstAttachment(company, from, to);
    const live = execFileSync("curl", ["-sfA", "Mozilla/5.0 (qa-replay)", want.url], { maxBuffer: 1 << 26 });
    console.log(`  BSE shows for ${want.picked} ${from}-${to}: ${want.label} ${want.url} ${live.length} bytes sha256 ${sha256(live)}`);
    if (!added.length && process.env.S2_KEEP) return console.log("  NO FILE for these inputs");
    if (added.length !== 1) fail(`the run saved ${added.length} files (${added.join(", ")}), not 1`);
    const got = fs.readFileSync(added[0]);
    console.log(`  saved ${added[0]}: ${got.length} bytes sha256 ${sha256(got)}`);
    if (!got.equals(live)) fail("the saved file differs from BSE's newest attachment for these inputs");
  },
  async cleanup() { other?.kill(); },
});
