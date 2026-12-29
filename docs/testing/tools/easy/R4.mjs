// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy R4 (recovery): the ECB cookie notice covers the Download link. Usage: node R4.mjs <cdpPort> [--runs-only]
// SYNTHETIC break: a style on the run page stretches ECB's own cookie notice over the whole page; its buttons stay clickable.
// Full mode records its own workflow WITHOUT touching the notice, so no recorded step can close it. A run closes no popup by
// itself, cookie notices included: it must stop, name the notice and wait, and the script then presses as the person.
import fs from "node:fs";
import { runCase, watchPages, download, sha256, sleep, fail } from "./lib.mjs";

const PAGE = "www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html";
let stop, seen;

// Runs inside the run page. Says whether the notice is what a click on the link would hit.
const cover = () => {
  const notice = document.querySelector("#cookieConsent");
  if (!notice?.offsetHeight) return false;
  if (!notice.dataset.qa) {
    notice.dataset.qa = "1";
    notice.style.cssText += ";position:fixed!important;top:0!important;left:0!important;right:0!important;bottom:auto!important;width:auto!important;height:calc(100vh + 400px)!important;min-height:calc(100vh + 400px)!important;max-height:none!important;margin:0!important;box-sizing:border-box!important;z-index:2147483000!important;background:rgba(255,255,255,.97)!important";
    document.addEventListener("click", (e) => {
      const button = e.target.closest?.("#cookieConsent button, #cookieConsent a");
      if (button) console.log(`QA-PRESS|${button.textContent.trim()} trusted=${e.isTrusted}`);
    }, true);
  }
  const link = document.querySelector('a[href*="eurofxref.zip"]')?.getBoundingClientRect();
  return !!link && notice.contains(document.elementFromPoint(link.x + link.width / 2, link.y + link.height / 2));
};

await runCase({
  id: "R4",
  recovery: true,
  title: "cookie notice covers Download",
  approvedName: "QA-EZ-F4-R4 cookie notice covers Download",
  choices: [/^Always .*CSV/i, "Only sometimes"],
  runs: 1,
  async record(app) {
    await app.address(PAGE);
    const link = app.recPage().locator('a[href*="eurofxref.zip"]').first();
    await link.scrollIntoViewIfNeeded();
    await sleep(2000);
    await app.realClick(link);
    await app.waitText(/Downloaded a file/, 30000);
  },
  async beforeRun(app) {
    seen = { covered: 0, asked: false, pressed: [] };
    stop = watchPages(app, /www\.ecb\.europa\.eu/,
      (page) => page.on("console", (m) => { if (m.text().startsWith("QA-PRESS|")) { seen.pressed.push(m.text().slice(9)); console.log(`  SYNTHETIC: ${m.text()}`); } }),
      async (page) => {
        if (await page.evaluate(cover)) seen.covered++;
        const bar = page.locator("#__conxa_handover_banner__");   // the run is waiting for the person
        if (!(await bar.count())) return;
        if (!seen.asked) {
          seen.early = seen.pressed.length > 0;
          await page.locator("#cookieConsent button", { hasText: /\bI accept\b/i }).first().click({ timeout: 5000 });
          seen.asked = true;
        }
        await bar.getByRole("button", { name: /^(Done|Just once)/ }).first().click({ timeout: 2000 });
      });
  },
  async check(_entry, added) {
    await stop();
    console.log(`  link seen under the notice ${seen.covered}x, pressed [${seen.pressed}], the run ${seen.asked ? "stopped to ask" : "did not stop"}`);
    if (!seen.covered) fail("break did not happen: the Download link was never under the cookie notice");
    if (seen.pressed.length !== 1 || !/accept[^]* trusted=true/i.test(seen.pressed[0]) || /\bnot\s+accept/i.test(seen.pressed[0])) fail(`expected one press of accept: [${seen.pressed}]`);
    if (!seen.asked || seen.early) fail("the run did not stop to ask about the notice");
    const direct = await download("https://www.ecb.europa.eu/stats/eurofxref/eurofxref.zip");
    const zip = added.find((f) => f.endsWith(".zip")) || fail("the run saved no zip");
    console.log(`  zip ${sha256(fs.readFileSync(zip)).slice(0, 16)}, ECB direct ${sha256(direct.body).slice(0, 16)}`);
    if (sha256(fs.readFileSync(zip)) !== sha256(direct.body)) fail("the saved zip differs from the ECB's current file");
  },
  async cleanup() { await stop?.(); },
});
