// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W9: create an issue with a title and body in the QA repository W7 made. Usage: node W9.mjs <cdpPort> [--runs-only] [--runs=N]
// Needs GitHub signed in on the Operations group page, and W7.mjs run first (state.json holds the repository).
// --runs-only needs the repository the W9 recording used. After the QA repos are deleted, run W7 then W9 in full mode.
// Every recording, test and run makes a REAL issue that this script does not delete. A default pass is 3 runs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCase, sleep, fail, Blocked } from "./lib.mjs";

const STATE = path.join(path.dirname(fileURLToPath(import.meta.url)), "state.json");
const REPO = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")).W7repo : undefined;
const title = (stamp, n) => `QA-EZ-F4-W9 ${n} issue ${stamp}`;
const body = (stamp, n) => `QA-EZ-F4-W9 ${n} body ${stamp}`;

await runCase({
  id: "W9",
  title: "create issue",
  approvedName: "QA-EZ-F4-W9 create issue",
  choices: [/^Always this/i, /^The same .* every time/i, "Yes, ask for approval first", "Different every time", /No, that only happened once/i],
  vary: [/title/i, /description|body|markdown|comment/i],
  proof: "Add a comment", // only on the finished issue's page
  inputs: (n, stamp) => [[/title/i, title(stamp, `run${n}`)], [/description|body|markdown|comment/i, body(stamp, `run${n}`)]],
  async record(app, stamp) {
    if (!REPO || !(await fetch(`https://github.com/${REPO}`)).ok) throw new Blocked(`no QA repository (${REPO}): run W7.mjs first`);
    await app.address(`github.com/${REPO}/issues/new`);
    const page = app.recPage();
    if (!(await page.locator('meta[name="user-login"]').getAttribute("content"))) throw new Blocked("GitHub is signed out: sign in under the Operations group page, then run again");
    await app.realClick(page.getByRole("textbox", { name: /Add a title|^Title/i }).first());
    await app.type(title(stamp, "rec"));
    await app.realClick(page.locator('textarea[aria-label="Markdown value"], textarea[placeholder^="Type your description"]').first());
    await app.type(body(stamp, "rec"));
    await app.markVaries(title(stamp, "rec"));
    await app.realClick(page.locator('button[data-testid="create-issue-button"], button:has-text("Create")').filter({ hasText: /^\s*Create/ }).last());
    await app.markVaries(body(stamp, "rec"));
    await page.waitForURL(/\/issues\/\d+$/, { timeout: 60000 });
    console.log(`  issue (recording): ${page.url()}`);
    await sleep(3000);
  },
  async check(entry, _added, values) {
    const url = entry.message.match(/URL: (https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)/)?.[1] || fail(`the run has no issue address: ${entry.message.slice(0, 200)}`);
    console.log(`  issue (run): ${url} "${values[0][1]}"`);
    let html = "";
    for (let tries = 0; tries < 5 && !(values.every((v) => html.includes(v[1]))); tries++) {
      await sleep(3000);
      html = await (await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (qa-replay)" } })).text();
    }
    const missing = values.filter((v) => !html.includes(v[1]));
    if (missing.length) fail(`${url} does not show ${missing.map((v) => `"${v[1]}"`).join(" and ")}`);
    // R2 records on the run2 issue and runs on the run3 one.
    if (values[0][1].includes(" run3 ")) {
      fs.writeFileSync(STATE, JSON.stringify({ ...JSON.parse(fs.readFileSync(STATE, "utf8")), W9issue: { repo: REPO, title: values[0][1] } }, null, 1));
    }
  },
});
