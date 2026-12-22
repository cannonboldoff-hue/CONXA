// --changed half replayed 2026-12-20, PASS. The full mode (no flag) has only run up to the schedule page, before a
// locator fix in helpers.mjs.
// SUBSTITUTE for MR1 while the owner is away: the same rename on a local page (SYNTHETIC; not a pass of MR1a, MR1b or MR1c).
// Usage: node MR1fx.mjs <cdpPort> [--changed]   (without --changed it records, checks one run, renames by itself and
// runs both halves in one go; with --changed it reuses that workflow for the two halves only).
// The rename is a file the page reads when it loads (fixtures/near-label.txt), removed again at the end. Not in run-all.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runMd, fail } from "./md.mjs";
import { nearCase, nearRuns } from "./helpers.mjs";

const RENAME = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../fixtures/near-label.txt");
const PAGE = "http://127.0.0.1:8099/near-label.html";
const changed = process.argv.includes("--changed");
if (changed && !process.argv.includes("--runs-only")) process.argv.push("--runs-only");
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const values = (kind) => [[/name/i, `QA-MD-MR1fx ${kind} name ${stamp}`], [/city/i, `QA-MD-MR1fx ${kind} city ${stamp}`]];
fs.rmSync(RENAME, { force: true });

await runMd({
  id: "MR1fx",
  title: "local page name renamed",
  approvedName: "QA-MD-MR1fx local page name renamed",
  choices: ["Yes, ask for approval first", /^Always this/i, "Different every time", /^Yes\b/i, /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/name/i, /city/i],
  proof: "Sent for",
  recovery: true,
  testInputs: () => values("test"),
  async record(app) {
    await app.address(PAGE);
    const page = app.recPage();
    await app.realClick(page.locator("#a"));
    await app.type(`QA-MD-MR1fx rec name ${stamp}`);
    await app.realClick(page.locator("#b"));
    await app.type(`QA-MD-MR1fx rec city ${stamp}`);
    await app.markVaries(`rec name ${stamp}`);
    await app.realClick(page.locator("button[type=submit]"));
    await app.markVaries(`rec city ${stamp}`);
    await page.getByText("Sent for").waitFor({ timeout: 15000 });
  },
  async listRun(app, name) {
    const spec = {
      label: /Your name/,
      now: /Your full name/,
      inputs: values,
      // The page keeps nothing: a finished run proves itself only through the workflow's own agreed check.
      async check(kind) { console.log(`  ${kind}: finished (the page keeps no record to check)`); },
      async untouched(kind) { console.log(`  ${kind}: stopped before the send`); },
    };
    const rename = () => fs.writeFileSync(RENAME, "Your full name");
    if (changed) { rename(); return nearCase(app, name, spec); }
    const entry = await app.runOnce(name, values("base"));
    if (!entry.ok) fail(`the base run did not finish: ${entry.message.slice(0, 300)}`);
    rename();
    await nearRuns(app, name, spec);
    return 1;
  },
  async cleanup() {
    fs.rmSync(RENAME, { force: true });
  },
});
