"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { waitForRunEnd, followToEnd } = require("../run_follow");

// Following a parked run must close its history row (EXEC-74 a).
function fakeHistory(row) {
  return { loadHistory: () => [row], updateRun: (id, patch) => { assert.equal(id, row.run_id); Object.assign(row, patch); } };
}

test("followToEnd moves a parked run's history row to how it ended", async () => {
  const row = { run_id: "r_3", at: new Date(Date.now() - 5000).toISOString(), status: "awaiting_auth", duration_ms: null, via: "chat" };
  const callTool = async () => JSON.stringify({ state: "completed", summary: " Done. ok " });
  const end = await followToEnd("r_3", { callTool, history: fakeHistory(row), intervalMs: 1 });
  assert.deepEqual(end, { state: "completed", summary: "Done. ok" });
  assert.equal(row.status, "completed");
  assert.equal(row.message, "Done. ok");
  assert.ok(row.duration_ms >= 5000);
});

test("followToEnd records an unknown run as failed", async () => {
  const row = { run_id: "r_4", status: "awaiting_auth" };
  const end = await followToEnd("r_4", { callTool: async () => JSON.stringify({ state: "unknown" }), history: fakeHistory(row), intervalMs: 1 });
  assert.equal(end.state, "failed");
  assert.equal(row.status, "failed");
  assert.equal(row.duration_ms, null);
});

test("waitForRunEnd polls past awaiting_auth, running and bad replies until the run ends", async () => {
  const replies = [
    JSON.stringify({ state: "awaiting_auth" }),
    "not json",
    JSON.stringify({ state: "running" }),
    JSON.stringify({ state: "completed", summary: "Done. ok" }),
  ];
  let calls = 0;
  const callTool = async (name, args) => {
    assert.equal(name, "get_execution_status");
    assert.deepEqual(args, { run_id: "r_1" });
    return replies[calls++];
  };
  const st = await waitForRunEnd("r_1", callTool, { intervalMs: 1 });
  assert.equal(st.state, "completed");
  assert.equal(calls, 4);
});

test("waitForRunEnd treats unknown as ended", async () => {
  const st = await waitForRunEnd("r_2", async () => JSON.stringify({ state: "unknown" }), { intervalMs: 1 });
  assert.equal(st.state, "unknown");
});
