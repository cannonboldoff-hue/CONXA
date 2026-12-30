"use strict";
// The 8 GB rule: a run gives way to what the person is doing, one scheduled run at a time.
const test = require("node:test");
const assert = require("node:assert");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

test("a background run lowers its own priority, and what it starts inherits that", () => {
  const mod = path.join(__dirname, "../../app/runs/low_priority.js");
  const code = `require(${JSON.stringify(mod)}).lowerPriority({ CONXA_LOW_PRIORITY: "1" });
    const child = require("child_process").execFileSync(process.execPath, ["-e", "process.stdout.write(String(require('os').getPriority()))"]);
    process.stdout.write(require("os").getPriority() + " " + child);`;
  const [own, child] = execFileSync(process.execPath, ["-e", code]).toString().split(" ").map(Number);
  assert.ok(own >= os.constants.priority.PRIORITY_BELOW_NORMAL, `own ${own}`);
  assert.ok(child >= os.constants.priority.PRIORITY_BELOW_NORMAL, `child ${child}`);
});

test("without the setting nothing changes", () => {
  const { lowerPriority } = require("../../app/runs/low_priority");
  const before = os.getPriority();
  lowerPriority({});
  assert.strictEqual(os.getPriority(), before);
});

test("scheduled runs wait their turn: one at a time unless set otherwise", () => {
  const { scheduledParallel } = require("../../app/runs/low_priority");
  assert.strictEqual(scheduledParallel({}), 1);
  assert.strictEqual(scheduledParallel({ CONXA_MAX_CONCURRENT_RUNS: "3" }), 3);
});
