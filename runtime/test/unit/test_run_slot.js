"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const runSlot = require("../../app/runs/run_slot");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "conxa-slot-"));

test("a second run waits until the first lets go", async () => {
  const dir = tmp();
  const a = await runSlot.acquire(dir, "run-a", { pollMs: 20 });
  assert.ok(a.release);
  assert.strictEqual(runSlot.allBusy(dir), true);
  let waited = false;
  let stop = false;
  const b = runSlot.acquire(dir, "run-b", { pollMs: 20, onWait: () => { waited = true; }, isDone: () => stop });
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(waited, "told it is waiting");
  a.release();
  const got = await b;
  assert.ok(got.release, "got its turn once the slot was free");
  got.release();
  assert.strictEqual(runSlot.allBusy(dir), false);
});

test("a waiting run that is cancelled gives up without a slot", async () => {
  const dir = tmp();
  const a = await runSlot.acquire(dir, "run-a", { pollMs: 20 });
  const b = await runSlot.acquire(dir, "run-b", { pollMs: 20, isDone: () => true });
  assert.strictEqual(b.waited, true);
  assert.strictEqual(b.release, undefined);
  a.release();
});

test("more slots let that many runs go at once", async () => {
  const dir = tmp();
  const env = { CONXA_MAX_CONCURRENT_RUNS: "2" };
  const a = await runSlot.acquire(dir, "a", { env, pollMs: 20 });
  const b = await runSlot.acquire(dir, "b", { env, pollMs: 20 });
  assert.ok(a.release && b.release);
  assert.strictEqual(runSlot.allBusy(dir, { env }), true);
  a.release(); b.release();
});
