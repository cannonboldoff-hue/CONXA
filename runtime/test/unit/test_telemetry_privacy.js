"use strict";
// Running stays on the computer: a usage report says who, what, when, and how it went — never
// anything the run typed, read or saw (docs/archive/design/Positioning-Local-First.md section 6).
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const { createTracker } = require("../../app/tracker");

function capture() {
  const bodies = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { bodies.push(body); res.writeHead(202); res.end("{}"); });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, bodies, url: `http://127.0.0.1:${server.address().port}/events` })));
}

test("a usage report carries codes and counts, never typed or page content", async (t) => {
  const { server, bodies, url } = await capture();
  t.after(() => server.close());
  const tracker = createTracker({ enabled: true, tracking_url: url, tracking_token: "k", workspace_id: "w" }, { workflow_id: "pay" });
  t.after(() => tracker.destroy());
  const run = tracker.forRun("r1", {});

  run.emit("step_fail", { si: 3, fc: "bad_input" });
  run.emit("drift_detected", { total: 4, missing: 2, drift_ratio: 0.5, missing_intents: ["Invoice of Priya Shah"], url: "https://bank.example/pay?account=998877" });
  run.emit("fork_decided", { si: 1, st: "unknown", mode: "run", src: "human", opt: "Priya" });
  run.emit("app_obs", { si: 2, title: "Delete Priya?", labels: ["Delete"] });
  run.emit("overlay_dismiss_rejected", { si: 2, why: "the button said Pay Priya" });
  run.emit("proof", { si: 2, rung: 2, v: "proven", w: ["text_appeared", "Balance 4,200"] });
  run.emit("anything_new", { si: 1, value: "hunter2", fc: "https://bank.example/x" });
  await tracker.flush();

  const sent = bodies.join("");
  for (const secret of ["Priya", "998877", "bank.example", "Balance", "hunter2", "Delete"]) {
    assert.ok(!sent.includes(secret), `"${secret}" must not leave the computer: ${sent}`);
  }
  const events = JSON.parse(bodies[0]).evts;
  assert.deepStrictEqual({ ...events[0], ts: 0 }, { e: "step_fail", ts: 0, si: 3, fc: "bad_input" });
  assert.strictEqual(events[1].drift_ratio, 0.5);
  assert.strictEqual(events[2].mode, "run");
  assert.deepStrictEqual(events[5].w, ["text_appeared"]);
});
