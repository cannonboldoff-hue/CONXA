// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Replayed 2026-12-19 from start to finish (PASS, issue #8 in the W7 repository).
// Easy R9 (recovery): the Create button's id, class, test id and variant changed. Usage: node R9.mjs <cdpPort> [--runs-only]
// Reuses the approved W9 workflow (run W7.mjs and W9.mjs first). One run makes one REAL issue, not deleted here.
// SYNTHETIC break: a script on the run page rewrites those attributes and keeps rewriting them.
import { runCase, watchPages, runEvents, sleep, fail } from "./lib.mjs";

const title = (stamp) => `QA-EZ-F4-R9 issue ${stamp}`;
const body = (stamp) => `QA-EZ-F4-R9 body ${stamp}`;
let stop, log, t0;

// Runs inside the run page, again and again: React puts the attributes back.
const change = () => {
  const b = document.querySelector('button[data-testid="create-issue-button"]') || window.__qaR9;
  if (!b?.isConnected) return;
  window.__qaR9 = b;
  b.removeAttribute("data-testid");
  b.removeAttribute("data-variant");
  b.id = b.className = "qa-r9";
  if (window.__qaR9on) return;
  window.__qaR9on = true;
  document.addEventListener("pointerdown", (e) => {
    const hit = e.target.closest?.("button");
    if (hit && /^\s*Create/.test(hit.textContent)) console.log(`QA-R9 click trusted=${e.isTrusted} id=${hit.id} testid=${hit.getAttribute("data-testid")} variant=${hit.getAttribute("data-variant")}`);
  }, true);
};

await runCase({
  id: "R9",
  reuse: "W9",
  recovery: true,
  approvedName: "QA-EZ-F4-W9 create issue",
  runs: 1,
  inputs: (i, stamp) => [[/title/i, title(stamp)], [/description|body|markdown|comment/i, body(stamp)]],
  async beforeRun(app) {
    log = [];
    t0 = Date.now();
    stop = watchPages(app, /github\.com\/.+\/issues\/new/,
      (page) => page.on("console", (m) => { if (m.text().startsWith("QA-R9")) { log.push(m.text()); console.log(`  SYNTHETIC: ${m.text()}`); } }),
      (page) => page.evaluate(change));
  },
  async check(entry, _added, values) {
    // How the Create step was found (print only): the resolve events whose signals name the old test id.
    for (const e of runEvents(entry.name, t0)) {
      if (e.event !== "resolve" || !JSON.stringify(e.signals).includes("create-issue-button")) continue;
      console.log(`  Create found by: ${e.signal} score=${e.score} margin=${e.margin} (${e.signals.map((s) => `${s.selector.slice(0, 60)} x${s.matches}`).join(" | ")})`);
    }
    if (!log.length) fail("no click seen on the Create button");
    if (log.length !== 1 || !log[0].includes("trusted=true id=qa-r9 testid=null variant=null")) fail(`break not applied, or more than one click: ${log.join(" / ")}`);
    const url = entry.message.match(/URL: (https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)/)?.[1] || fail(`the run has no issue address: ${entry.message.slice(0, 200)}`);
    console.log(`  issue (run): ${url} "${values[0][1]}"`);
    let html = "";
    for (let tries = 0; tries < 5 && !values.every((v) => html.includes(v[1])); tries++) {
      await sleep(3000);
      html = await (await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (qa-replay)" } })).text();
    }
    const missing = values.filter((v) => !html.includes(v[1]));
    if (missing.length) fail(`${url} does not show ${missing.map((v) => `"${v[1]}"`).join(" and ")}`);
  },
  async cleanup() { await stop?.(); },
});
