"use strict";
// EZ-51: a list that reads under half the recorded rows is a warning in the run, never a failure.
// EZ-74b: an Enter that should pick a suggestion with no words to pick fails its own step (not a silent pass),
// so a ticket cannot be made without its label while the run still says "Create" was at fault.
const test = require("node:test");
const assert = require("node:assert");

const { noteShortRead, HANDLERS } = require("../../app/handlers");

test("a list that reads under half the recorded rows adds one warning, and does not throw", () => {
  const ctx = { runKeep: { warnings: [] } };
  noteShortRead(ctx, { recorded_rows: 14 }, new Array(6).fill({ a: "x" }));
  noteShortRead(ctx, { recorded_rows: 14 }, new Array(6).fill({ a: "x" }));
  assert.strictEqual(ctx.runKeep.warnings.length, 1, "same warning is not repeated");
  assert.match(ctx.runKeep.warnings[0], /read 6 rows, but 14 were recorded/);
});

test("half or more of the recorded rows, or no recorded count, adds no warning", () => {
  const ctx = { runKeep: { warnings: [] } };
  noteShortRead(ctx, { recorded_rows: 14 }, new Array(7).fill({ a: "x" }));
  noteShortRead(ctx, {}, new Array(1).fill({ a: "x" }));
  assert.deepStrictEqual(ctx.runKeep.warnings, []);
});

test("an Enter after an empty label box picks nothing (EZ-29) but the run names that box (EZ-74b)", async () => {
  const step = { type: "keyboard_shortcut", value: "Enter", handler_hints: { suggestion_input: "label" } };
  const ctx = { runKeep: { warnings: [] } };
  await HANDLERS.keyboard_shortcut({}, step, { label: "" }, ctx);   // no page touched: nothing to pick
  assert.match(ctx.runKeep.warnings[0], /"label" box was empty/);
});
