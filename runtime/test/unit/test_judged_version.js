"use strict";
// PG-35: a run its caller judged (Auto approve, a checked list) runs only the steps that were judged, also when the
// engine's own sync on start brings a newer version; and an answer never continues a run in changed steps.
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const RUNTIME = path.join(__dirname, "..", "..");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const steps = (word) => JSON.stringify([{ type: "navigate", url: `data:text/html,<p>${word}` }, { type: "navigate", url: `data:text/html,<p>${word} two` }]);
const manifest = (version) => JSON.stringify({ slug: "pay", name: "Pay", version, required_runtime: ">=0.0.0", inputs_required: [], checksum: {} });

function writeFiles(dir, version, exec) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "manifest.json"), manifest(version));
  fs.writeFileSync(path.join(dir, "execution.json"), exec);
  fs.writeFileSync(path.join(dir, "inputs.json"), JSON.stringify({ inputs: [] }));
  fs.writeFileSync(path.join(dir, "version.json"), JSON.stringify({ skill_version: version }));
}

async function engine(t, { release } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-judged-"));
  const CONXA_DIR = path.join(root, "install"), CONXA_DATA_DIR = path.join(root, "data");
  const ws = path.join(CONXA_DIR, "skill-packs", "ws1");
  const current = path.join(ws, "_default", "pay", "current");
  writeFiles(path.join(ws, "_default", "pay", "v1"), "1", steps("one"));
  fs.symlinkSync(path.join(ws, "_default", "pay", "v1"), current, "junction");
  let asked = 0;
  const cloud = http.createServer((_req, res) => {
    asked++;
    const files = [["manifest.json", manifest("2")], ["execution.json", release || ""], ["inputs.json", '{"inputs":[]}']];
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ skills: [{ name: "pay", group: "_default", version: "2", action: "update",
      files: files.map(([p, c]) => ({ path: p, content_base64: Buffer.from(c).toString("base64"), sha256: sha(c) })) }] }));
  });
  await new Promise((r) => cloud.listen(0, "127.0.0.1", r));
  fs.writeFileSync(path.join(ws, "pack.json"), JSON.stringify({ workspace_id: "ws1", skills: ["pay"], groups: [{ id: "g1", name: "G", apps: [] }], tracking: { enabled: false },
    ...(release ? { sync_endpoint: `http://127.0.0.1:${cloud.address().port}/delta` } : {}) }));
  fs.mkdirSync(path.join(CONXA_DATA_DIR, "identity"), { recursive: true });
  fs.writeFileSync(path.join(CONXA_DATA_DIR, "identity", "agent_ws1.json"), JSON.stringify({ token: "cxa_test" }));
  const child = spawn(process.execPath, ["app/server.js"], { cwd: RUNTIME, stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, CONXA_DIR, CONXA_DATA_DIR, CONXA_SKIP_SELF_UPDATE: "1" } });
  t.after(async () => {
    const gone = new Promise((r) => child.on("exit", r));
    child.kill();
    await gone;
    cloud.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const pending = new Map();
  let buf = "", id = 0;
  child.stdout.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) !== -1; buf = buf.slice(i + 1)) {
      try { const m = JSON.parse(buf.slice(0, i)); if (pending.has(m.id)) pending.get(m.id)(m); } catch (_) { /* not a reply */ }
    }
  });
  const send = (method, params) => new Promise((r) => {
    pending.set(++id, r);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  const run = async (args) => {
    const r = await send("tools/call", { name: "execute_skill", arguments: { skill: "pay", workspace_id: "ws1", watch: false, ...args } });
    return r.result.content.map((c) => c.text || "").join("\n");
  };
  return { run, current, asked: () => asked };
}

test("a release the engine fetches on start is not run in place of the steps that were judged", async (t) => {
  const e = await engine(t, { release: steps("two") });
  const judged = sha(steps("one"));
  assert.match(await e.run({ _steps_sha: judged }), /^This workflow changed since it was checked\. Nothing was run\./);
  assert.strictEqual(e.asked(), 1, "the newer release came from the engine's own sync");
  // The same steps judged again run, and a run nobody judged (a schedule) runs the current release.
  assert.match(await e.run({ _steps_sha: sha(steps("two")) }), /^Done/);
  assert.match(await e.run({ _trigger: "scheduled" }), /^Done/);
});

test("an answer does not continue a run whose steps changed while it waited", async (t) => {
  const e = await engine(t);
  assert.match(await e.run({ _stop_before_step: 1 }), /paused|stopped/i);
  fs.writeFileSync(path.join(e.current, "execution.json"), steps("two"));
  assert.match(await e.run({ resume_from: 1, _guard_release: true }), /^This workflow changed while it was waiting, so it ended there\./);
  assert.match(await e.run({}), /^Done/, "the waiting page was let go and a new run starts");
});

test("an answer still continues a run whose steps are the same", async (t) => {
  const e = await engine(t);
  await e.run({ _stop_before_step: 1 });
  assert.match(await e.run({ resume_from: 1, _guard_release: true }), /^Done/);
});
