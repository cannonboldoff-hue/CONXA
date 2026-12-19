// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W7: create a public GitHub repository with a README. Usage: node W7.mjs <cdpPort> [--runs-only] [--runs=N]
// Every recording, test and run makes a REAL repository that this script does not delete (names are printed): 5 per full default pass.
// Needs GitHub signed in on the Operations group page.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCase, sleep, fail, Blocked } from "./lib.mjs";

const STATE = path.join(path.dirname(fileURLToPath(import.meta.url)), "state.json");
const get = async (url) => {
  for (let tries = 0; ; tries++) {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (qa-replay)" } });
    if (r.ok) return r.text();
    if (tries === 5) fail(`GET ${url} answered ${r.status}`);
    await sleep(3000);
  }
};
const repo = (stamp, n) => `QA-EZ-F4-W7-${stamp}-${n}`;
const about = (stamp, n) => `QA-EZ F4 pass repo ${stamp} ${n}`;
const values = (stamp, n) => [[/name/i, repo(stamp, n)], [/description/i, about(stamp, n)]];

await runCase({
  id: "W7",
  title: "create repo",
  approvedName: "QA-EZ-F4-W7 create repo",
  choices: [/^Always this/i, "Yes, ask for approval first", "Different every time", /No, that only happened once/i],
  vary: [/name/i, /description/i],
  proof: "Initial commit", // only on the new repository's page, not on the form
  testInputs: (stamp) => { console.log(`  repo (test): ${repo(stamp, "test")}`); return values(stamp, "test"); },
  inputs: (n, stamp) => values(stamp, `run${n}`),
  async record(app, stamp) {
    await app.address("github.com/new");
    const page = app.recPage();
    if (!(await page.locator('meta[name="user-login"]').getAttribute("content"))) throw new Blocked("GitHub is signed out: sign in under the Operations group page, then run again");
    console.log(`  repo (recording): ${repo(stamp, "rec")}`);
    await app.realClick(page.locator("#repository-name-input"));
    await app.type(repo(stamp, "rec"));
    await app.realClick(page.locator('input[name="Description"]'));
    await app.type(about(stamp, "rec"));
    await app.markVaries(repo(stamp, "rec"));
    await app.realClick(page.locator('button[aria-labelledby*="add-readme"]'));
    await app.markVaries(about(stamp, "rec"));
    await sleep(3000); // the name check
    await app.realClick(page.locator('button[type="submit"]').filter({ hasText: "Create repository" }));
    await page.waitForURL((u) => u.pathname.endsWith(repo(stamp, "rec")), { timeout: 60000 });
    await sleep(3000);
  },
  async check(entry, _added, typed) {
    const name = typed[0][1], description = typed[1][1];
    console.log(`  repo (run): ${name}`);
    const url = entry.message.match(/URL: (https:\/\/github\.com\/[\w.-]+\/[\w.-]+)/)?.[1] || fail(`the run has no repository address: ${entry.message.slice(0, 200)}`);
    if (!url.endsWith(`/${name}`)) fail(`the run ended on ${url}, not on ${name}`);
    if (!(await get(url)).includes(description)) fail(`${url} does not show the description "${description}"`);
    const readme = await get(`${url.replace("github.com", "raw.githubusercontent.com")}/HEAD/README.md`);
    if (!readme.includes(name) || !readme.includes(description)) fail(`README of ${name} reads: ${readme.slice(0, 200)}`);
    // W9 files its issues in this repository.
    const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
    fs.writeFileSync(STATE, JSON.stringify({ ...state, W7repo: new URL(url).pathname.slice(1) }, null, 1));
  },
});
