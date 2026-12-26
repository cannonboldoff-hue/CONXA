"use strict";
// Bugs reported during the pilot, each kept as a test on a stand-in page (docs/testing/23-PILOT-BUG-FIXING.md, step 5).
// To add one: save a page as test/fixtures/pilot/PB-<number>-<words>.html with made-up names, never a customer's page or
// data, then copy the test below and see it fail before the fix.

const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");

const button = (name) => ({ type: "click", validation: { assertions: [] }, identity_bundle: {
  signals: [{ engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", inner_text: name }, frame_chain: [], shadow_path: [] } });

/** Runs the steps on a saved page. `check(page)` looks at the page itself: never trust the run's own word. */
async function onPage(file, steps, check) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(pathToFileURL(path.join(__dirname, "..", "fixtures", "pilot", file)).href);
    let error = null;
    await runPlan(page, steps, {}, 0, "pilot-bug", { downloadQueue: [], dialogQueue: [] }).catch((e) => { error = e; });
    await check(page, error);
  } finally {
    await browser.close();
  }
}

test("PB-000: a renamed button stops the run, and the button now in its place is never pressed", async () => {
  await onPage("PB-000-renamed-button.html", [button("Submit return")], async (page, error) => {
    assert.ok(error, "the run must stop");
    assert.strictEqual(await page.title(), "Returns");
  });
});

test("PB-000: the same step works once it is pointed at the new name", async () => {
  await onPage("PB-000-renamed-button.html", [button("File this return")], async (page, error) => {
    assert.ifError(error);
    assert.strictEqual(await page.title(), "sent");
  });
});
