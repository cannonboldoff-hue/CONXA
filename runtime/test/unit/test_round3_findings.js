"use strict";
// Round-3 retest (2026-12-11): a missing banner can be skipped after a person's yes; a read of a title's own words
// is not a result; a read's value is its own proof; a run paused for a yes can be cancelled by its run id.
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-r3-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { missingStepSkipped } = require("../../app/run");
const { readOnlyTitle } = require("../../app/handlers");
const { requiredRungFor } = require("../../app/proof/proof");
const park = require("../../app/recovery/recovery_park");
const skips = require("../../app/popups/step_skip_memory");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

const button = (name, extra = {}) => ({ type: "click", intent: `Press ${name}`, identity_bundle: {
  signals: [{ engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", inner_text: name } }, ...extra });
const ctx = (extra = {}) => ({ answerPopups: true, slug: "s", tracker: { emit() {} }, ...extra });
const state = () => ({ loopDepth: 0, forkDepth: 0, inputs: {}, warnings: [], skippedByInput: [] });

test("a missing button is asked about only when the next step's button is there, and a yes is remembered", async () => {
  const page = await browser.newPage();
  await page.setContent("<button>Files changed</button>");
  const banner = button("Dismiss", { source_step_key: "k4" });
  const next = button("Files changed");

  const pause = await missingStepSkipped(ctx(), state(), banner, page, 3, next).then(() => null, (e) => e);
  assert.ok(pause.forkPause);
  assert.deepStrictEqual(pause.info.skipStep, { step_key: "k4", name: "Dismiss" });

  // The next step is not there either: nothing is asked and the step fails as before.
  assert.strictEqual(await missingStepSkipped(ctx(), state(), banner, page, 3, button("Not here")), false);
  // Nobody watching and nobody said yes before: no skip.
  assert.strictEqual(await missingStepSkipped(ctx({ scheduled: true }), state(), banner, page, 3, next), false);
  // A step that cannot be undone is never skipped, remembered or not.
  const remembered = { stepSkips: [{ step_key: "k4", name: "Dismiss" }], scheduled: true };
  assert.strictEqual(await missingStepSkipped(ctx(remembered), state(), { ...banner, destructive: true }, page, 3, next), false);
  const s = state();
  assert.strictEqual(await missingStepSkipped(ctx(remembered), s, banner, page, 3, next), true);
  assert.match(s.warnings[0], /was skipped/);
  await page.close();
});

test("a skipped step is kept, and forgotten once when the admin turns it down", () => {
  const dir = process.env.CONXA_DIR;
  skips.remember(dir, "ws", "wf", { step_key: "k4", name: "Dismiss" });
  assert.ok(skips.has(skips.load(dir, "ws", "wf"), { step_key: "k4", name: "Dismiss" }));
  const turnedDown = [{ id: "x1", step_key: "k4", name: "Dismiss" }];
  assert.strictEqual(skips.drop(dir, "ws", "wf", turnedDown), 1);
  skips.remember(dir, "ws", "wf", { step_key: "k4", name: "Dismiss" });
  assert.strictEqual(skips.drop(dir, "ws", "wf", turnedDown), 0);
});

test("a read that returned only the title it was recorded on is not a result", () => {
  const step = { identity_bundle: { fingerprint: { tag: "b", inner_text: "Extended Forecast for" } } };
  assert.ok(readOnlyTitle(step, "extended_forecast_for", "Extended Forecast for"));
  assert.ok(!readOnlyTitle(step, "extended_forecast_for", "Sunny, 31"));
  assert.ok(!readOnlyTitle({ identity_bundle: { fingerprint: { tag: "a", inner_text: "Extended Forecast for" } } }, "extended_forecast_for", "Extended Forecast for"));
});

test("a read's value is its own proof, whatever page check it carries", () => {
  assert.strictEqual(requiredRungFor({ type: "extract" }, { hasRequiredAssertion: true }), "performed");
});

test("a paused run is found by the run id its caller was told", () => {
  park.setParked("w:s", { pauseRunId: "r2", runId: "r1" });
  assert.strictEqual(park.keyForRun("r2"), "w:s");
  assert.strictEqual(park.keyForRun("r1"), "w:s");
  assert.strictEqual(park.keyForRun("r9"), null);
  park.setParked("w:s", null);
});

test("a heading the person kept as the value is a result, even with the recorded words (BUG-31)", () => {
  const step = { extract: { source: "text", heading_ok: true }, identity_bundle: { fingerprint: { tag: "h3", inner_text: "New Window" } } };
  assert.ok(!readOnlyTitle(step, "new_window", "New Window"));
});

test("a bare heading page is an answer, a heading with a table after it is not (BUG-31)", async () => {
  const page = await browser.newPage();
  try {
    await page.setContent("<main><div class=example><h3 id=a>New Window</h3></div></main><footer>Powered by</footer>");
    assert.strictEqual(await page.locator("#a").evaluate(require("../../app/page_scripts").hasContentUnder), false);
    await page.setContent("<div><b id=b>Extended Forecast for</b></div><table><tr><td>Today High: 51</td></tr></table>");
    assert.strictEqual(await page.locator("#b").evaluate(require("../../app/page_scripts").hasContentUnder), true);
  } finally { await page.close(); }
});

test("a run that paused after its sign-in wait says what it is waiting on (BUG-29)", () => {
  const registry = require("../../app/runs/run_registry");
  registry._resetAuth();
  const guard = { step_index: 7, step_intent: "Click Create", run_id: "r_p" };
  registry.recordCallResult("r_p", "s", { content: [{ type: "text", text: "Paused before (run_id: r_p)" }], _meta: { "conxa/guard": guard } }, { continuation: true });
  const got = registry.status("r_p");
  assert.strictEqual(got.state, "paused");
  assert.deepStrictEqual(got.pause, { "conxa/guard": guard });
  registry._resetAuth();
});
