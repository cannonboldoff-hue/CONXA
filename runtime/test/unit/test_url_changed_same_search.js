"use strict";
// EZ-12: searching again for the words the recording started on leaves the address unchanged.
const test = require("node:test");
const assert = require("node:assert");
const { evaluateAssertion } = require("../../app/proof/assertions");

const URL_Q = "https://shop.example/search?q=blue+lamp&type=items";
const check = { type: "url_changed", target: URL_Q, required: true, timeout_ms: 10 };
const ENTER = { type: "keyboard_shortcut", value: "Enter" };
const run = (url, inputs, step = ENTER) =>
  evaluateAssertion([], { url: () => url }, check, inputs, { url }, 50, step);

test("same search as the address: passes, but is not proof", async () => {
  const r = await run(URL_Q, { term: "Blue Lamp" });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.answer, "cant_tell");
});

test("a dead click, a path part, or a very short value still fails", async () => {
  assert.strictEqual((await run(URL_Q, { term: "blue lamp" }, { type: "click" })).ok, false);
  assert.strictEqual((await run("https://shop.example/find/lamp", { term: "lamp" })).ok, false);
  assert.strictEqual((await run("https://shop.example/list?page=10", { n: "10" })).ok, false);
});

test("other words, or a step that cannot be undone: unchanged address still fails", async () => {
  assert.strictEqual((await run(URL_Q, { term: "red chair" })).ok, false);
  assert.strictEqual((await run(URL_Q, {})).ok, false);
  assert.strictEqual((await run(URL_Q, { term: "blue lamp" }, { ...ENTER, destructive: true })).ok, false);
});

test("that pass is never read as the action having landed", async () => {
  const { guardDecision, createActionGuard } = require("../../app/recovery/cascade");
  const step = { ...ENTER, validation: { assertions: [check] } };
  const page = { url: () => URL_Q, evaluate: async () => null, frames: () => [], mainFrame: () => null };
  const guard = createActionGuard(step, { acted: true });
  assert.notStrictEqual(await guardDecision(page, step, { term: "blue lamp" }, { url: URL_Q }, guard), "recovered");
});
