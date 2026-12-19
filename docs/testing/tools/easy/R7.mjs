// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// --runs-only passed on 2026-12-19 (full mode too, before the run-1 brk=false check was added).
// Easy R7 (recovery): a menu item that only shows while the menu is hovered. Usage: node R7.mjs <cdpPort> [--runs-only]
// Needs the local fixture server on 8099 (in docs/testing/fixtures: python -m http.server 8099). Not a public site:
// Amazon showed a human check (owner, 2026-12-16). Nothing leaves this computer.
// SYNTHETIC break (run 2 only): a script on the run page swallows the first hover, so the sub-menu shows only on a second one.
import { runCase, runEvents, watchPages, uncleanEvents, sleep, fail } from "./lib.mjs";

const URL_ = "http://127.0.0.1:8099/hover-fixture.html";
let stop, seen, n, since;

const serverUp = async () => {
  if (!(await fetch(URL_).then((r) => r.ok, () => false))) fail(`the fixture server is down: start it for ${URL_}`);
};

// Runs inside the run page. Notes every hover and click; with `brk` the first hover leaves the sub-menu hidden.
const observe = (brk) => {
  if (!/hover-fixture/.test(location.pathname)) return;
  window.__qaBreak ||= brk; // run 2 adds a second init script: every one of them runs before the page is ready
  const go = () => {
    const brk = window.__qaBreak;
    const p = document.getElementById("products"), sub = document.getElementById("sub");
    if (window.__qaR7 || !p) return;
    const q = (window.__qaR7 = []);
    let enters = 0;
    const note = (m) => q.push(`${m} enters=${enters} brk=${brk} sub=${getComputedStyle(sub).display}`);
    if (brk) {
      const style = document.createElement("style");
      style.textContent = "#products:hover ul{display:none !important} #products.open ul{display:block !important}";
      document.head.append(style);
    }
    p.addEventListener("mouseenter", (e) => {
      enters++;
      if (brk && enters >= 2) p.classList.add("open");
      note(`mouseenter trusted=${e.isTrusted}`);
    });
    p.addEventListener("mouseleave", () => { if (brk) p.classList.remove("open"); note("mouseleave"); });
    document.addEventListener("click", (e) => note(`click ${e.target.id || e.target.tagName} trusted=${e.isTrusted}`), true);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
  else go();
};

await runCase({
  id: "R7",
  recovery: true,
  title: "hover menu fixture",
  approvedName: "QA-EZ-F4-R7 hover menu fixture",
  choices: [/^Always this/i],
  proof: "pricing", // the word the page writes into its log line
  runs: 2,
  async record(app) {
    await serverUp();
    await app.address(URL_);
    const page = app.recPage();
    await app.realClick(page.locator("#pricing"), page.locator("#products"));
    const log = await page.evaluate(() => window.__log.join());
    if (log !== "pricing") fail(`the recording click did not land on Pricing: page log "${log}"`);
  },
  async beforeRun(app, i) {
    await serverUp();
    await stop?.();
    n = i;
    since = Date.now();
    seen = { events: [], log: [] };
    // The run may hover before the watcher reaches its page, so watching (and the break) is armed for every new document.
    for (const c of app.browser.contexts()) await c.addInitScript(observe, i === 2);
    stop = watchPages(app, /hover-fixture/, null, async (page) => {
      await page.evaluate(observe, i === 2);
      const now = await page.evaluate(() => ({ events: window.__qaR7 || [], log: window.__log || [] }));
      if (now.events.length >= seen.events.length) seen = now;
    });
  },
  async check(entry) {
    await sleep(500);
    await stop();
    console.log(`  ${n === 2 ? "SYNTHETIC break run" : "unchanged run"}: ${seen.events.join(" ; ")} ; page log [${seen.log}]`);
    const clicks = seen.events.filter((e) => e.startsWith("click"));
    if (clicks.length !== 1 || !/^click pricing trusted=true/.test(clicks[0])) fail(`expected one real click on Pricing: ${clicks.join(" / ") || "none seen"}`);
    if (seen.log.join() !== "pricing") fail(`the page log is [${seen.log}], not pricing`);
    if (n === 1 && seen.events.some((e) => e.includes("brk=true"))) fail("run 1 was meant to be unchanged, but the break was armed");
    const unclean = n === 1 ? uncleanEvents(runEvents(entry.name, since)) : [];
    if (unclean.length) fail(`the run without the break was not clean: ${unclean.join(", ")}`);
    if (n !== 2) return;
    if (!seen.events.some((e) => /^mouseenter .* enters=1 brk=true sub=none/.test(e))) fail("break did not happen: the first hover still showed the sub-menu");
    if (!(Number(clicks[0].match(/enters=(\d+)/)[1]) >= 2)) fail("break did not happen: the click came without a second hover");
  },
  async cleanup() { await stop?.(); },
});
