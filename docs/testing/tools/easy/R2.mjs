// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Replayed 2026-12-19 from start to finish (full mode): the script passes, the case is FAIL for EZ-97 (5 s miss on the
// changed issue, also without the break). Build questions change wording between builds; a new one stops
// full mode (add it to `choices`). --runs-only is not affected.
// Easy R2 (recovery): the issue list redraws its rows while the run clicks a filtered issue. Usage: node R2.mjs <cdpPort> [--runs-only] [--no-break]
// Two runs: run 1 has no break and must be clean (no missed look-up, no retry: EZ-97), run 2 has it.
// SYNTHETIC break: a script on the run page replaces every issue row by a copy every 40 ms for 8 s, starting when the run
// pauses for the yes before that click, so the click is due while the rows are being redrawn. --no-break: no redraw in either run (PARTIAL).
// Full mode records the workflow. Reads only: nothing is created on the site. Needs the W9 issues in the W7 repository (state.json).
import fs from "node:fs";
import { runCase, runEvents, watchPages, uncleanEvents, fail, Blocked } from "./lib.mjs";

const { W7repo: REPO, W9issue } = JSON.parse(fs.readFileSync(new URL("./state.json", import.meta.url), "utf8"));
const page_ = async (url) => (await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (qa-replay)" } })).text();
const WANT = W9issue?.title || ""; // recorded with its run2 twin, run with this run3 one
const QUERY = "is:issue state:open run3"; // the whole filter: the run card's box starts empty
const heard = new WeakSet();
let stop, log, since, workflow, from, brk, n;
const MS = 8000;

// Runs inside the run page.
const watchClicks = () => {
  if (window.__qaR2) return;
  window.__qaR2 = { count: 0, from: 0 };
  document.addEventListener("pointerdown", (e) => {
    const a = e.target.closest?.("a");
    if (a && /\/issues\/\d+$/.test(a.getAttribute("href"))) console.log(`QA-R2 click ${a.textContent.trim()} | redraws=${window.__qaR2.count} connected=${e.target.isConnected} msAfterStart=${window.__qaR2.from ? Date.now() - window.__qaR2.from : -1}`);
  }, true);
};
const redraw = (ms) => {
  const q = window.__qaR2;
  if (!q || q.from) return false;
  const rows = () => [...document.querySelectorAll('a[href*="/issues/"]')].filter((a) => /\/issues\/\d+$/.test(a.getAttribute("href")));
  if (!rows().length) return false;
  q.from = Date.now();
  const iv = setInterval(() => {
    for (const li of new Set(rows().map((a) => a.closest("li") || a.parentElement))) li.replaceWith(li.cloneNode(true));
    q.count++;
    if (Date.now() - q.from > ms) { clearInterval(iv); console.log(`QA-R2 redraw done count=${q.count}`); }
  }, 40);
  return true;
};

await runCase({
  id: "R2",
  recovery: true,
  title: "issue list filter",
  approvedName: "QA-EZ-F4-R2 issue list filter",
  choices: [/Stop and report/i, /different every time/i, /^Always this/i, /No, that only happened once/i, /The same [\w ]+ every time/i, /Yes, ask for approval first/i],
  vary: [/search/i, /issue/i],
  proof: "Add a comment", // only on an issue's own page
  runs: 2,
  inputs: () => [[/search/i, QUERY], [/^\s*issue/i, WANT]],
  async record(app) {
    if (!REPO || W9issue?.repo !== REPO || !(await fetch(`https://github.com/${REPO}`)).ok) throw new Blocked(`no QA repository with the W9 issues (${REPO}): run W7.mjs and W9.mjs first`);
    await app.address(`github.com/${REPO}/issues`);
    const page = app.recPage();
    if (!(await page.locator('meta[name="user-login"]').getAttribute("content"))) throw new Blocked("GitHub is signed out: sign in under the Operations group page, then run again");
    await app.realClick(page.locator("#issues-index-filter-input"));
    await app.type(" run2");
    await app.key("{ENTER}");
    const link = page.getByRole("link", { name: new RegExp(`^${WANT.replace(" run3 ", " run2 ")}`) }); // the repo may hold older run2 issues
    await link.waitFor({ timeout: 45000 });
    await app.markVaries("run2");
    await app.realClick(link);
    await page.waitForURL(/\/issues\/\d+$/, { timeout: 60000 });
  },
  async beforeRun(app, i) {
    if (!WANT) throw new Blocked("state.json names no W9 issue: run W7.mjs and W9.mjs first"); // an empty title would match any click
    await stop?.();
    n = i;
    brk = i > 1 && !process.argv.includes("--no-break");
    log = []; from = 0; since = Date.now();
    workflow = JSON.parse(fs.readFileSync(new URL("./state.json", import.meta.url), "utf8")).R2;
    let read = 0, paused = false;
    stop = watchPages(app, /github\.com\/.+\/issues/,
      (page) => {
        if (heard.has(page)) return; // a second listener would count every click twice
        heard.add(page);
        page.on("console", (m) => { if (m.text().startsWith("QA-R2")) { log.push(m.text()); console.log(`  SYNTHETIC: ${m.text()}`); } });
      },
      async (page) => {
        await page.evaluate(watchClicks);
        if (!brk || from) return;
        if (!paused && Date.now() - read > 200) { read = Date.now(); paused = runEvents(workflow, since).some((e) => e.event === "span_park_created"); }
        if (paused && (await page.evaluate(redraw, MS))) { from = Date.now(); console.log(`  SYNTHETIC: rows redraw for ${MS / 1000} s from the pause`); }
      });
  },
  async check(entry) {
    const clicks = log.filter((l) => l.startsWith("QA-R2 click"));
    if (clicks.length !== 1 || !clicks[0].includes(WANT)) fail(`expected one click, on "${WANT}": ${clicks.join(" / ") || "none seen"}`);
    if (n === 1) {
      const unclean = uncleanEvents(runEvents(entry.name, since));
      if (unclean.length) fail(`the run without the break was not clean, so a retry cannot be put down to the break (EZ-97): ${unclean.join(", ")}`);
    }
    if (brk) {
      const resumed = Date.parse(runEvents(workflow, since).find((e) => e.event === "recovery_park_resumed")?.ts) || 0;
      if (!from || !resumed || resumed - from >= MS || !(Number(clicks[0].match(/redraws=(\d+)/)[1]) > 0)) fail("break did not happen: the rows were not being redrawn when the click step started");
      console.log(`  click step started ${((resumed - from) / 1000).toFixed(1)} s into the redraw`);
    }
    const url = entry.message.match(/URL: (https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)/)?.[1] || fail(`the run has no issue address: ${entry.message.slice(0, 200)}`);
    if (!(await page_(url)).includes(`<title>${WANT}`)) fail(`${url} is not the issue "${WANT}"`);
  },
  async cleanup() { await stop?.(); },
});
