"use strict";
// EZ-95: "the box is gone" looks at visible boxes only, before the action and after it. Many sites keep a hidden
// role="dialog" on every page. A recorded Enter that closes a box and leaves the page, on real headless Chromium.

const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { verifyStep, capturePreStepSignature } = require("../../app/run");
const { watchedAbsents } = require("../../app/proof/assertions");

const HIDDEN = '<div role="dialog" style="display:none">Keyboard shortcuts</div>'
  + '<div role="dialog" style="height:0;overflow:hidden"><p>Squashed shut</p></div>';
const OPEN = '<div role="dialog"><form action="/results"><input name="q" value="selenium"></form></div>';
const STEP = { type: "keyboard_shortcut", value: '{"key":"Enter"}', validation: { assertions: [
  { type: "selector_absent", target: '[role="dialog"]', required: true, timeout_ms: 1500 },
] } };

async function pressEnter(browser, start) {
  const page = await browser.newPage();
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html",
    body: route.request().url().includes("/results") ? `<h1>Results</h1>${HIDDEN}` : start }));
  await page.goto("http://site.test/");
  const baseline = await capturePreStepSignature(page, [], watchedAbsents(STEP, {}));
  if (start.includes("<input")) {
    await page.press("input", "Enter");
    await page.waitForURL("**/results*");
  } else await page.keyboard.press("Enter");
  const verdict = await verifyStep(page, STEP, {}, baseline);
  await page.close();
  return verdict;
}

test("a box that closed with the page is proven gone; a dead press and a hidden box prove nothing", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const left = await pressEnter(browser, OPEN + HIDDEN);
    assert.deepStrictEqual([left.pass, left.results[0].fresh], [true, true], "Enter closed the box and left the page");
    const dead = await pressEnter(browser, '<div role="dialog">Still open</div>' + HIDDEN);
    assert.strictEqual(dead.pass, false, "the box is still showing");
    // A wrapper with no size whose only child is position:fixed is still an open box.
    const flat = await pressEnter(browser, '<div role="dialog"><div style="position:fixed;top:0;left:0">Still open</div></div>');
    assert.strictEqual(flat.pass, false, "what the box holds is still showing");
    const never = await pressEnter(browser, HIDDEN);
    assert.deepStrictEqual([never.pass, never.results[0].answer], [true, "cant_tell"], "only a hidden box was ever there");
  } finally {
    await browser.close();
  }
});
