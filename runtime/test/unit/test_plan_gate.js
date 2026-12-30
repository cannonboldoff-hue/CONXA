"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { hasEnded, endedFor } = require("../../app/runs/plan_gate");

test("no plan recorded never stops a run", () => {
  assert.strictEqual(hasEnded(undefined), false);
  assert.strictEqual(hasEnded({}), false);
  assert.strictEqual(hasEnded({ active: true, paid_until: null }), false);
});

test("an inactive plan or a passed paid_until stops runs", () => {
  assert.strictEqual(hasEnded({ active: false }), true);
  assert.strictEqual(hasEnded({ active: true, paid_until: 1000 }, 1_000_001), true);
  assert.strictEqual(hasEnded({ active: true, paid_until: 1000 }, 999_000), false);
});

test("reads the plan kept in pack.json, and a missing pack is not an end", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plan-"));
  fs.mkdirSync(path.join(dir, "ws"));
  fs.writeFileSync(path.join(dir, "ws", "pack.json"), JSON.stringify({ plan: { active: false } }));
  assert.strictEqual(endedFor(dir, "ws"), true);
  assert.strictEqual(endedFor(dir, "other"), false);
});
