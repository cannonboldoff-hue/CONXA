"use strict";

// A run parked for a person (a hand-over) whose page is then closed, by Stop or because nobody answered in time, reads
// as ended afterwards, not "paused" for ever, and a late "Done" does not start it again. Drives the real MCP path
// (server.js) on a data: page.
//
// Run: node test/e2e/integration_stop_parked_run.js

const os = require("os");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

const RUNTIME_DIR = path.join(__dirname, "..", "..");

let failures = 0;
function check(cond, label) {
  if (cond) console.log(`ok - ${label}`);
  else { failures++; console.log(`not ok - ${label}`); }
}

function writeSkill(skillPacksDir, workspaceId, slug) {
  const dir = path.join(skillPacksDir, workspaceId, "_default", slug, "current");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({
    slug, name: slug, version: "0.0.1", required_runtime: ">=0.0.0",
    company: workspaceId, target_url: "", inputs_required: [], checksum: {},
  }));
  fs.writeFileSync(path.join(dir, "execution.json"), JSON.stringify([
    { type: "navigate", url: "data:text/html,<title>x</title><p>hello" },
    { type: "handover", message: "Please sign in the browser, then click Done." },
    { type: "navigate", url: "data:text/html,<p>never</p>" },
  ]));
  fs.writeFileSync(path.join(dir, "inputs.json"), JSON.stringify({ inputs: [] }));
  fs.writeFileSync(path.join(dir, "recovery.json"), JSON.stringify({ steps: [] }));
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-hostop-e2e-"));
  const CONXA_DIR = path.join(tmpRoot, "install");
  const CONXA_DATA_DIR = path.join(tmpRoot, "data");
  const workspaceId = "hostop-ws";
  const skillPacksDir = path.join(CONXA_DIR, "skill-packs");

  writeSkill(skillPacksDir, workspaceId, "handover-skill");

  fs.writeFileSync(path.join(skillPacksDir, workspaceId, "pack.json"), JSON.stringify({
    workspace_id: workspaceId, skill_pack_version: "0.0.1", required_runtime: ">=0.0.0",
    target_url: "", protected_url: "",
    skills: ["handover-skill"], tracking: { enabled: false },
    groups: [{ id: "g1", name: "G", apps: [] }],
  }));
  fs.mkdirSync(path.join(CONXA_DATA_DIR, "cache", "sessions"), { recursive: true });

  const env = Object.assign({}, process.env, {
    CONXA_DIR, CONXA_DATA_DIR, CONXA_SKIP_SELF_UPDATE: "1",
    CONXA_HANDOVER_INCALL_MS: "400", CONXA_HANDOVER_PARK_TTL_MS: "3000",
  });
  const child = spawn(process.execPath, ["app/server.js"], { cwd: RUNTIME_DIR, env, stdio: ["pipe", "pipe", "pipe"] });
  let stderrBuf = "";
  child.stderr.on("data", (d) => { stderrBuf += d.toString(); });

  let id = 1;
  const pending = new Map();
  let buf = "";
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx); buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_) { continue; }
      if (msg.id != null && pending.has(msg.id)) {
        const { resolve } = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });
  function send(method, params = {}) {
    const reqId = id++;
    const msg = JSON.stringify({ jsonrpc: "2.0", id: reqId, method, params });
    child.stdin.write(msg + "\n");
    return new Promise((resolve) => { pending.set(reqId, { resolve }); });
  }

  try {
    await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });

    const tool = async (name, args) => (await send("tools/call", { name, arguments: args })).result;
    const statusOf = async (run_id) => JSON.parse((await tool("get_execution_status", { run_id })).content[0].text);
    for (const how of ["stop", "nobody"]) {
      const paused = await tool("execute_skill", { skill: "handover-skill", workspace_id: workspaceId, watch: false });
      const runId = (paused._meta || {})["conxa/handover"]?.run_id;
      check(!!runId, `${how}: the run is parked for the person`);
      check((await statusOf(runId)).state === "paused", `${how}: it reads as paused while it waits`);
      if (how === "stop") {
        const said = JSON.parse((await tool("cancel_execution", { run_id: runId })).content[0].text);
        check(said.cancelled === true, "stop: the engine says it was cancelled");
      } else await new Promise((r) => setTimeout(r, 3500));
      const after = await statusOf(runId);
      check(after.state === (how === "stop" ? "cancelled" : "failed"), `${how}: it reads as ended afterwards (got ${after.state}: ${after.summary.slice(0, 80)})`);
      const resumeDir = path.join(CONXA_DATA_DIR, "resume"); // the late "Done"
      fs.mkdirSync(resumeDir, { recursive: true });
      fs.writeFileSync(path.join(resumeDir, `${runId}.cmd`), "");
      await new Promise((r) => setTimeout(r, 12000));
      check((await statusOf(runId)).state === after.state, `${how}: a late Done does not start it again`);
    }
  } finally {
    child.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  if (failures) console.log("--- server stderr tail ---\n" + stderrBuf.split("\n").slice(-40).join("\n"));
  console.log(`# fail ${failures}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
