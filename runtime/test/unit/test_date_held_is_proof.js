"use strict";
// T-BUG-08: a typed date the box holds, read back, proves the date step. A scheduled run used to stop as "couldn't
// confirm" when nothing else on the page changed.
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { executeStep } = require("../../app/handlers");

test("a typed date that the box keeps is marked as held", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<label>Date: <input id="d"></label>');
  const step = { type: "date_pick", selector: "#d", value: "{{date}}",
    identity_bundle: { signals: [{ engine: "css-id", selector: "#d", durability: 0.9 }] },
    handler_hints: { control_kind: "date_picker", date_picker: { display_format: "MM/DD/YYYY", open: "#d" } } };
  const io = {};
  await executeStep(page, step, { date: "2026-01-20" }, io);
  assert.strictEqual(await page.inputValue("#d"), "01/20/2026");
  assert.strictEqual(io.heldValue, true);
});
