"use strict";
// A step whose button is gone, done by the person.
const test = require("node:test");
const assert = require("node:assert");
const { click, PAGE, run, bar } = require("../fixtures/learned_steps_page");
const learned = require("../../app/popups/learned_steps");

test("a step whose button is gone is done by the person, once, and that way again later", async () => {
  const moved = PAGE('<button onclick="did(\'dispatch\')">Dispatch parcel</button>');
  const { error, log, kept } = await run(moved, [click("Ship it"), click("Next")], );   // the next step is there, so the run first offers to skip it
  assert.ok(error && error.forkPause);
  assert.deepStrictEqual([log, kept], [[], []]);
  const byHand = await run(moved, [click("Ship it")], { person: async (page) => {
    await page.locator("#__conxa_handover_banner__").waitFor();
    await page.getByText("Move this bar").click();
    await page.getByRole("button", { name: "Dispatch parcel" }).click();
    await bar(page, "Done");
    await bar(page, "Every time");
  } });
  assert.ifError(byHand.error);
  assert.deepStrictEqual(byHand.log, ["dispatch"]);
  assert.strictEqual(byHand.kept[0].signature, null);
  const have = [{ id: "b", often: "always", step_key: "Ship it", signature: null, steps: [click("Dispatch parcel")] }];
  const later = await run(moved, [click("Ship it")], { watched: false, have });
  assert.ifError(later.error);
  assert.deepStrictEqual(later.log, ["dispatch"]);
  // Never in place of a step that cannot be undone, and never for a script or a hand-over step.
  const risky = await run(moved, [click("Ship it", { destructive: true })], { watched: false, have });
  assert.deepStrictEqual(risky.log, []);
  assert.ok(risky.error);
  assert.deepStrictEqual(learned.usable([{ step_key: "x", steps: [{ type: "navigate" }] }, { step_key: "x", steps: [] }]), []);
});
