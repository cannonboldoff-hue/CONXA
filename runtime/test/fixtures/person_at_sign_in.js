"use strict";
// Loaded into the engine under test (node --require): its browser stays hidden, and a "person" types the password on the
// site's login page once the run asks for it. CONXA_TEST_PERSON: "signs_in", or anything else for nobody there.
const { chromium } = require("playwright");
const launch = chromium.launch.bind(chromium);
chromium.launch = async (opts = {}) => {
  const browser = await launch({ ...opts, headless: true });
  if (process.env.CONXA_TEST_PERSON !== "signs_in") return browser;
  const busy = new Set();
  const timer = setInterval(async () => {
    for (const page of browser.contexts().flatMap((c) => c.pages())) {
      if (busy.has(page) || !page.url().endsWith("/login")) continue;
      busy.add(page);
      try {
        await page.locator("#__conxa_handover_banner__").waitFor({ timeout: 3000 }).catch(() => {}); // a sign-in window opened before a run has none
        await page.fill("#password", "secret");
        await page.click("#go");
        await page.waitForTimeout(500);
      } catch (_) { /* a check's own tab, closed meanwhile */ }
      busy.delete(page);
    }
  }, 200);
  timer.unref();
  browser.on("disconnected", () => clearInterval(timer));
  return browser;
};

// CONXA_TEST_PANEL: the run believes its page sits in the app's own panel, as every run a person starts there does.
if (process.env.CONXA_TEST_PANEL) {
  const engine = require("../../app/browser");
  const get = engine.getCachedBrowser;
  engine.getCachedBrowser = async (...a) => { const r = await get(...a); return r && r.context ? { ...r, hostOwned: true } : r; };
}

// CONXA_TEST_SLOW_SAVE: saving the new sign-in takes this many ms longer, so a test can press Stop while it runs.
if (process.env.CONXA_TEST_SLOW_SAVE) {
  const engine = require("../../app/browser");
  const save = engine.saveReAuthState;
  engine.saveReAuthState = async (...a) => {
    process.stderr.write("TEST_SAVE_STARTED\n");
    await new Promise((r) => setTimeout(r, Number(process.env.CONXA_TEST_SLOW_SAVE)));
    return save(...a);
  };
}
