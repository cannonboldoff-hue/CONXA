"use strict";

// BUG-36: a scheduled run's reply is kept where the app can show it, newest first, capped, one row per run id.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { appendRunHistory } = require("../../app/schedule/scheduler_daemon");

test("appendRunHistory keeps the newest first, one row per run id, and drops the oldest past the cap", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sched-hist-")), "scheduler", "history.json");
  appendRunHistory(file, { at: 1, skill: "a", ok: true, message: "one", run_id: "r1" }, 3);
  appendRunHistory(file, { at: 2, skill: "a", ok: false, message: "two", run_id: "r2" }, 3);
  appendRunHistory(file, { at: 3, skill: "a", ok: true, message: "two again", run_id: "r2" }, 3);
  appendRunHistory(file, { at: 4, skill: "a", ok: true, message: "four", run_id: "r4" }, 3);
  appendRunHistory(file, { at: 5, skill: "a", ok: true, message: "five", run_id: "r5" }, 3);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, "utf8")).map((r) => r.message), ["five", "four", "two again"]);
});

test("appendRunHistory starts again from a file that cannot be read", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sched-hist-")), "history.json");
  fs.writeFileSync(file, "{ not json");
  appendRunHistory(file, { at: 1, skill: "a", ok: true, message: "one", run_id: "" });
  assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf8")).length, 1);
});
