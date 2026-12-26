"use strict";
// Loaded into the engine under test (node --require): its browser stays hidden, and a "person" closes the popup and presses
// Done, but only 4 s after the bar shows, when the run has given up waiting in the call and parked.
const { chromium } = require("playwright");
const launch = chromium.launch.bind(chromium);
chromium.launch = async (opts = {}) => {
  const browser = await launch({ ...opts, headless: true });
  let since = 0, busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    for (const page of browser.contexts().flatMap((c) => c.pages())) {
      try {
        const bar = page.locator("#__conxa_handover_banner__");
        if (!(await bar.count())) { since = 0; continue; }
        since = since || Date.now();
        if (Date.now() - since < 4000) continue;
        if (await page.locator("[data-x]").count()) await page.locator("[data-x]").first().click({ timeout: 2000 });
        await bar.getByRole("button", { name: "Done" }).click({ timeout: 2000 }).catch(() => {});
        await bar.getByRole("button", { name: "Just once" }).click({ timeout: 2000 }).catch(() => {});
        since = 0;
      } catch (_) { /* the page moved on */ }
    }
    busy = false;
  }, 200);
  timer.unref();
  browser.on("disconnected", () => clearInterval(timer));
  return browser;
};
