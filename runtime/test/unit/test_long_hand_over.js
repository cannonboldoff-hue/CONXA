"use strict";
// A hand-over that outlasts the wait inside the call parks the run, and the run carries on by itself when the person presses
// Done. The rest of it asks exactly as it did before: about a popup, and before a step that can't be undone.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const RUNTIME = path.join(__dirname, "..", "..");
const press = (name, over = {}) => ({ type: "click", intent: name, source_step_key: name, selector: `internal:role=button[name="${name}"]`, validation: { assertions: [] }, ...over,
  identity_bundle: { signals: [{ engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.9 }], fingerprint: { role: "button", tag: "button", inner_text: name }, frame_chain: [], shadow_path: [] } });
const forGood = { destructive: true };
const HOURS = '<div data-p style="position:fixed;inset:0;z-index:9;background:#fff"><h2>Office hours</h2><button data-x>Got the hours</button></div>';
const TOUR = '<div data-p role="dialog" aria-modal="true" style="position:fixed;inset:0;background:#fff"><h2>New here?</h2><button>Take a tour</button><button>Got it</button></div>';

// `hours` / `tour`: the button whose press brings that popup up; "" for the hours = there when the page opens.
async function start(t, { hours = "", tour = null, steps, args = {} }) {
  const did = [];
  const server = http.createServer((req, res) => {
    const to = new URL(req.url, "http://x");
    if (to.pathname === "/did") { did.push(to.searchParams.get("w")); return res.end("ok"); }
    res.setHeader("content-type", "text/html");
    return res.end(`<!doctype html><title>Desk</title><button>Look</button><button>Send</button><button>Pay</button><div id="p">${hours ? "" : HOURS}</div><script>
      document.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || b.closest("[id*=conxa_hand]")) return;
        fetch("/did?w=" + encodeURIComponent(b.innerText));
        if (b.closest("[data-p]")) return b.closest("[data-p]").remove();
        document.body.append(b.innerText + " is done now, and saved");
        if (b.innerText === ${JSON.stringify(hours)}) p.innerHTML = ${JSON.stringify(HOURS)};
        if (b.innerText === ${JSON.stringify(tour)}) p.innerHTML = ${JSON.stringify(TOUR)}; });</script>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-long-"));
  const CONXA_DIR = path.join(root, "install"), CONXA_DATA_DIR = path.join(root, "data");
  const ws = path.join(CONXA_DIR, "skill-packs", "ws1");
  const dir = path.join(ws, "_default", "pay", "current");
  fs.mkdirSync(dir, { recursive: true });
  const write = (at, name, what) => fs.writeFileSync(path.join(at, name), JSON.stringify(what));
  write(dir, "manifest.json", { slug: "pay", name: "Pay", version: "1", required_runtime: ">=0.0.0", target_url: base, group_id: "g1", inputs_required: [], checksum: {} });
  write(dir, "execution.json", [{ type: "navigate", url: `${base}/` }, ...steps]);
  write(dir, "inputs.json", { inputs: [] });
  write(ws, "pack.json", { workspace_id: "ws1", skills: ["pay"], tracking: { enabled: false }, groups: [{ id: "g1", name: "Desk group", apps: [] }] });
  const child = spawn(process.execPath, ["--require", path.join(RUNTIME, "test", "fixtures", "person_at_hand_over.js"), "app/server.js"], { cwd: RUNTIME, stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, CONXA_DIR, CONXA_DATA_DIR, CONXA_SKIP_SELF_UPDATE: "1", CONXA_ACTION_TIMEOUT_MS: "800", CONXA_SECONDARY_ACTION_TIMEOUT_MS: "400", CONXA_HANDOVER_INCALL_MS: "1500" } });
  t.after(async () => {
    const gone = new Promise((r) => child.on("exit", r));
    child.kill();
    await gone;
    server.closeAllConnections();
    server.close();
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
  const send = (method, params) => new Promise((r) => { pending.set(++id, r); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  const call = async (name, a) => (await send("tools/call", { name, arguments: a })).result;
  await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  const run = (more = {}) => call("execute_skill", { skill: "pay", workspace_id: "ws1", watch: true, _trigger: "manual", answer_popups: true, _pause_before_irreversible: true, ...args, ...more });
  // The run after its park: waits until the person is done and it stops for something else, or ends.
  const afterPark = async (parked) => {
    const run_id = parked._meta["conxa/handover"].run_id;
    for (const end = Date.now() + 40000; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
      const now = JSON.parse((await call("get_execution_status", { run_id, wait_seconds: 20 })).content[0].text);
      if (now.state !== "running" && !(now.pause || {})["conxa/handover"]) return now;
    }
    throw new Error("the run never carried on");
  };
  return { did, run, afterPark };
}

test("after a long hand-over the run still asks before a step that can't be undone", async (t) => {
  const { did, run, afterPark } = await start(t, { steps: [press("Look"), press("Send", forGood)] });
  const now = await afterPark(await run());
  assert.ok((now.pause || {})["conxa/guard"], JSON.stringify(now));
  assert.deepStrictEqual(did, ["Got the hours", "Look"]);
});

test("a yes given before a long hand-over still holds after it", async (t) => {
  const { did, run, afterPark } = await start(t, { hours: "Send", steps: [press("Send", forGood), press("Look"), press("Pay", forGood)] });
  const guard = (await run())._meta["conxa/guard"];
  const now = await afterPark(await run({ resume_from: guard.step_index, _guard_release: true }));
  assert.ok(!now.pause, JSON.stringify(now));
  assert.deepStrictEqual(did, ["Send", "Got the hours", "Look", "Pay"]);
});

test("a popup met after a long hand-over is asked about", async (t) => {
  const { did, run, afterPark } = await start(t, { tour: "Look", steps: [press("Look"), press("Send")] });
  const now = await afterPark(await run());
  assert.ok((now.pause || {})["conxa/fork"], JSON.stringify(now));
  assert.deepStrictEqual(did, ["Got the hours", "Look"]);
});
