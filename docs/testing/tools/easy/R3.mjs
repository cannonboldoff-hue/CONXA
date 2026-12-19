// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy R3 (recovery): the row's action button is below the visible part. Usage: node R3.mjs <cdpPort> [--runs-only]
// SYNTHETIC break: a style on the run page pushes the list table 150% of the window height down.
// Full mode records the workflow. Changes nothing in Salesforce (it only opens the row's menu). Needs the account "QA- Pilot Co".
import { runCase, watchPages, sleep, fail, Blocked } from "./lib.mjs";

const LIST = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com/lightning/o/Account/list";
let stop, log;

// Runs inside the run page.
const push = () => {
  if (!document.getElementById("qa-r3")) {
    const style = document.createElement("style");
    style.id = "qa-r3";
    style.textContent = "table { margin-top: 150vh !important; }";
    document.head.append(style);
  }
  if (window.__qaR3) return;
  window.__qaR3 = true;
  // Where the button would be had nothing scrolled: its place plus every scroll above it.
  addEventListener("pointerdown", (e) => {
    const path = e.composedPath();
    const button = path.find((n) => n.tagName === "BUTTON" && /Show Actions/.test(n.textContent));
    if (!button) return;
    let scrolled = 0;
    for (const n of path) scrolled += n.scrollTop || 0;
    const top = button.getBoundingClientRect().top;
    console.log(`QA-R3 click trusted=${e.isTrusted} top=${Math.round(top)} unscrolledTop=${Math.round(top + scrolled)} innerHeight=${innerHeight} row=${(path.find((n) => n.tagName === "TR")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60)}`);
  }, true);
};

await runCase({
  id: "R3",
  recovery: true,
  title: "row action below the fold",
  approvedName: "QA-EZ-F4-R3 row action below the fold",
  choices: [/Stop and report/i, /^Stop(?! and)/i, /^Always this/i, /No, that only happened once/i],
  vary: [], // the search word stays fixed
  proof: "Change Owner", // only in the opened row menu
  runs: 1,
  async record(app) {
    await app.address(LIST);
    const page = app.recPage();
    if (await page.locator('input[type="password"]').count()) throw new Blocked("Salesforce is signed out: sign in under My applications and the Operations group page, then run again");
    await app.realClick(page.getByPlaceholder("Search this list..."));
    await app.type("Pilot");
    await app.key("{ENTER}");
    const actions = page.getByRole("button", { name: /Show Actions/i });
    for (let i = 0; i < 30 && (await actions.count()) !== 1; i++) await sleep(1000);
    if ((await actions.count()) !== 1) fail(`the search left ${await actions.count()} rows, expected one`);
    await app.realClick(actions);
    await page.getByRole("menuitem", { name: "Change Owner" }).waitFor({ timeout: 20000 });
    await sleep(2000);
  },
  async beforeRun(app) {
    log = [];
    stop = watchPages(app, /force\.com\/lightning\/o\/Account\/list/,
      (page) => page.on("console", (m) => { if (m.text().startsWith("QA-R3")) { log.push(m.text()); console.log(`  SYNTHETIC: ${m.text()}`); } }),
      async (page) => {
        await page.evaluate(push);
        // The row's name sits in a shadow root: only Playwright's text search reads it.
        if (!log.includes("row") && (await page.getByRole("button", { name: /Show Actions/i }).count()) === 1 && (await page.locator("tr", { hasText: "QA- Pilot Co" }).count()) === 1) log.push("row");
        const menu = await page.getByRole("menuitem", { name: "Change Owner" }).isVisible();
        if (menu && !log.includes("menu")) log.push("menu");
      });
  },
  async check() {
    const clicks = log.filter((l) => l.startsWith("QA-R3 click"));
    if (clicks.length !== 1 || !/trusted=true/.test(clicks[0]) ) fail(`expected one real click on Show Actions: ${clicks.join(" / ") || "none seen"}`);
    const [, unscrolled, height] = clicks[0].match(/unscrolledTop=(-?\d+) innerHeight=(\d+)/).map(Number);
    if (!(unscrolled > height)) fail(`break did not happen: the button was not below the visible part (${unscrolled} <= ${height})`);
    if (!log.includes("row")) fail("the list was not down to the one row, QA- Pilot Co");
    if (!log.includes("menu")) fail("the row menu with Change Owner did not open");
  },
  async cleanup() { await stop?.(); },
});
