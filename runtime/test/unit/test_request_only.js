"use strict";
// LFB-033: a last click that only sent a request reads "couldn't confirm", but not when something a person could see
// changed: the step's own check saw its result, or the page moved with no own check saying "not there".

const test = require("node:test");
const assert = require("node:assert");
const { requestOnlyWeak } = require("../../app/run");

const gate = (extra = {}) => ({ requestOnly: true, ...extra });
const base = { effect: null, hasReq: false, safe: true };
const results = (...rs) => ({ results: rs.map(([type, answer]) => ({ type, answer })) });

test("the step's own check saw its result: not weak", () => {
  assert.strictEqual(requestOnlyWeak(gate(), results(["text_present", "yes"]), base), false);
});

test("an own check that said 'not there' stays weak even if the page moved", () => {
  assert.strictEqual(requestOnlyWeak(gate({ pageMoved: true }), results(["text_present", "no"]), base), true);
});

test("no own check and the page moved: not weak; not moved: weak (a request alone, LFB-019)", () => {
  assert.strictEqual(requestOnlyWeak(gate({ pageMoved: true }), null, base), false);
  assert.strictEqual(requestOnlyWeak(gate(), null, base), true);
});

test("a box still holding what was typed (value_equals) says nothing about the click", () => {
  assert.strictEqual(requestOnlyWeak(gate(), results(["value_equals", "yes"]), base), true);
});

test("a quiet screen on a step that cannot be undone is weak, as before", () => {
  assert.strictEqual(requestOnlyWeak({ quiet: true, pageMoved: true }, results(["text_present", "yes"]), { ...base, safe: false }), true);
  assert.strictEqual(requestOnlyWeak({ quiet: true }, null, base), false);
});

test("no gate, a recorded effect check, a required check or a step that cannot be repeated: unchanged", () => {
  assert.strictEqual(requestOnlyWeak(null, null, base), false);
  assert.strictEqual(requestOnlyWeak(gate(), null, { ...base, effect: {} }), false);
  assert.strictEqual(requestOnlyWeak(gate(), null, { ...base, hasReq: true }), false);
  assert.strictEqual(requestOnlyWeak(gate(), null, { ...base, safe: false }), false);
});
