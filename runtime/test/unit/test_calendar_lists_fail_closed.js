"use strict";
// MD-04 review: a year/month list that cannot be found or set, with no heading to read the month from, must stop the run.
// It used to be swallowed, and the day was clicked in whatever month showed (asked 2027-01-18, got 2026-12-18).
// Real headless Chromium, a small calendar written for the test.

const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { executeStep } = require("../../app/handlers");

const PAGE = `
<input id="dob" aria-label="Start date" readonly>
<div id="pop" hidden>
  <div class="days"><button data-date="2026-12-18" onclick="window.log.push('pick 2026-12-18')">18</button></div>
</div>
<script>
  window.log = [];
  document.getElementById("dob").onclick = () => { document.getElementById("pop").hidden = false; };
</script>`;

const stepWith = (hints) => ({
  type: "date_pick", selector: "#dob", value: "{{when}}",
  identity_bundle: { signals: [{ engine: "css-id", selector: "#dob", durability: 0.9 }], fingerprint: { tag: "input", role: "textbox" } },
  handler_hints: { control_kind: "date_picker", date_picker: { open: "#dob", grid: "#pop", cell_attr: "data-date", kind: "single", strategy: "grid_only", ...hints } },
});

async function run(t, hints) {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(PAGE);
  let error = null;
  try {
    await executeStep(page, stepWith(hints), { when: "2026-12-18" }, {});
  } catch (e) {
    error = e;
  }
  return { error, log: await page.evaluate(() => window.log) };
}

test("a year/month list that cannot be set, with no heading to confirm the month, stops before any day is clicked", async (t) => {
  const { error, log } = await run(t, { year_select: "#missing-year", month_select: "#missing-month" });
  assert.ok(error, "the run stops");
  assert.match(String(error.message), /year or month list could not be set/);
  assert.deepStrictEqual(log, []);
});

test("with a heading to confirm the month, a list that cannot be set does not stop the run by itself", async (t) => {
  const page = PAGE.replace('<div class="days">', '<span class="mh">December 2026</span><div class="days">');
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const tab = await browser.newPage();
  await tab.setContent(page);
  await executeStep(tab, stepWith({ header: ".mh", year_select: "#missing-year" }), { when: "2026-12-18" }, {});
  assert.deepStrictEqual(await tab.evaluate(() => window.log), ["pick 2026-12-18"]);
});
