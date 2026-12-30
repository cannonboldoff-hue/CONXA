"use strict";
// However a run ends, it lets go of the run slot and the site's lock, closes its browser once, and does nothing more on
// a page after Stop (RT-23, RT-24).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-cleanup-"));
process.env.CONXA_DIR = home;
process.env.CONXA_DATA_DIR = home;

const test = require("node:test");
const assert = require("node:assert");
const { EventEmitter } = require("node:events");
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const { closeDown } = require("../../app/server/execute/end");
const { relockAfterHandover } = require("../../app/server/execute/locks");
const { stopped } = require("../../app/server/execute/stopped");
const { recoverStep } = require("../../app/recovery/cascade");
const { listSkills, getSkillInputs } = require("../../app/server/tools_skills");
const runSlot = require("../../app/runs/run_slot");

function run(more = {}) {
  const closed = [];
  const closes = (name) => ({ close: async () => { closed.push(name); } });
  return { closed, runId: "r1", hostRunId: "r1", watch: true, hostOwned: false, leaseKey: null, page: closes("page"),
    browser: closes("browser"), context: Object.assign(new EventEmitter(), closes("context")), openedTabs: new Set(),
    attachPageListeners: null, trackOpenedTab: null, hostRelease: () => { closed.push("lock"); }, phase: () => {},
    exec: {}, resolved: [], primary: { entry: { slug: "s" } }, execCancelled: () => false, ...more };
}

test("a run whose first page never opened still closes its browser and lets go of the lock", async () => {
  const r = run({ page: null });
  await closeDown(r); // a real event emitter refuses off("page", null)
  assert.deepStrictEqual(r.closed, ["context", "browser", "lock"]);
});

test("a run's own page listeners are taken off the browser, which may go on to another run", async () => {
  const r = run({ watch: false, attachPageListeners: () => {}, trackOpenedTab: () => {} });
  r.context.on("page", r.attachPageListeners).on("page", r.trackOpenedTab);
  await closeDown(r);
  assert.strictEqual(r.context.listenerCount("page"), 0);
  assert.deepStrictEqual(r.closed, ["page", "lock"]);
});

test("a clean-up that fails halfway still lets go of the lock", async () => {
  const r = run({ attachPageListeners: () => {} });
  r.context.off = () => { throw new Error("gone"); };
  await assert.rejects(closeDown(r), /gone/);
  assert.deepStrictEqual(r.closed, ["page", "lock"]);
});

test("stopped while waiting for its turn after a hand-over: page and browser are closed once", async () => {
  const other = await runSlot.acquire(home, "another run");
  try {
    const r = run({ hostRelease: null, execCancelled: () => true });
    const err = await relockAfterHandover(r).then(() => assert.fail("it had no turn"), (e) => e);
    assert.strictEqual(err.cancelled, true);
    await stopped(r, err);
    assert.deepStrictEqual(r.closed, ["page", "context", "browser"]);
  } finally { other.release(); }
});

test("a step that fails after Stop is not recovered", async () => {
  const touched = [];
  const page = new Proxy({}, { get: (_, k) => { if (k !== "then") touched.push(String(k)); return () => { throw new Error("used"); }; } });
  await assert.rejects(
    recoverStep(page, { type: "click" }, {}, "s", 0, "#x", { emit: () => {} }, new Error("element is not enabled"), () => true),
    (e) => e.cancelled === true);
  assert.deepStrictEqual(touched, []);
});

test("list_skills and get_skill_inputs answer", async () => {
  const dir = path.join(home, "skill-packs", "ws1", "_default", "pay", "current");
  fs.mkdirSync(dir, { recursive: true });
  const inputs = { inputs: [{ name: "invoice" }] };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ slug: "pay", name: "Pay", version: "1", required_runtime: ">=0.0.0", inputs_required: ["invoice"], checksum: {} }));
  fs.writeFileSync(path.join(dir, "execution.json"), "[]");
  fs.writeFileSync(path.join(dir, "inputs.json"), JSON.stringify(inputs));
  fs.writeFileSync(path.join(home, "skill-packs", "ws1", "pack.json"), JSON.stringify({ workspace_id: "ws1", skills: ["pay"], tracking: { enabled: false } }));
  const listed = JSON.parse((await listSkills({})).content[0].text);
  assert.strictEqual(listed.total, 1);
  assert.strictEqual(listed.skills[0].skill, "pay");
  assert.ok(!("notice" in listed));
  assert.deepStrictEqual(JSON.parse((await getSkillInputs({ skill: "pay" })).content[0].text), inputs);
});
