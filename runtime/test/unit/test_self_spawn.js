"use strict";
// The packaged engine starting itself must say so: without PKG_EXECPATH emptied, the packaging tool
// makes the new process behave like plain Node, which reads "schedule" as a file name. That left the
// scheduler unable to start at all.
const test = require("node:test");
const assert = require("node:assert");
const { selfSpawnEnv, resolveEngineCommand } = require("../../app/schedule/scheduler_daemon");

test("a copy of the engine started by the engine starts as the engine", () => {
  assert.deepStrictEqual(selfSpawnEnv({ A: "1", PKG_EXECPATH: "C:/x.exe" }), { A: "1", PKG_EXECPATH: "" });
  assert.strictEqual(resolveEngineCommand().command, process.execPath);
});
