"use strict";
// End-to-end proof of the COMPLETE self-healing loop through the real exe + MCP, with the
// agent role scripted (exactly the protocol Claude follows):
//   execute_skill (broken step) -> runtime returns the armed recovery request -> "agent" reads the
//   numbered element list, nominates the right one → execute_skill resume_from + step_overrides →
//   the step heals and the run reaches "Done."
//
// Usage: node gate_recovery_loop.js <path-to-host-exe> [app-layer-dir]   (env PLAYWRIGHT_BROWSERS_PATH required)

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const { stageGate, FIXTURE_DIR } = require("../gate_stage");

const exe = process.argv[2] ? path.resolve(process.argv[2]) : "";
if (!exe || !fs.existsSync(exe)) { console.error(`host exe not found: ${exe}`); process.exit(2); }

const FIXTURE_URL = pathToFileURL(path.join(FIXTURE_DIR, "fixture.html")).href;

// Click step whose recorded identity matches NOTHING on the live page (wrong testid, wrong
// accessible name, no fallbacks) — so Tier 1 AND Tier 2 are genuinely exhausted. The actual
// actionable element (data-testid=gate-btn) still exists, so a recovering agent reading the DOM
// inventory can identify and select it. This is the case only the agent tier can heal.
const BROKEN_EXECUTION = [
  { type: "navigate", url: "{{fixture_url}}" },
  { type: "if_present", selector: "#cookie-banner", timeout_ms: 1500, steps: [{ type: "click", selector: "#accept-cookies" }] },
  {
    type: "click",
    identity_bundle: {
      signals: [{ engine: "css", selector: "[data-testid=\"phantom-xyz\"]", durability: 0.95 }],
      fingerprint: { role: "button", aria_label: "Submit Order Now", inner_text: "Submit Order Now", data_testid: "phantom-xyz" },
      stable_hash: "", frame_chain: [],
    },
    validation: { assertions: [{ type: "text_present", target: "clicked", required: true }] },
  },
];

const { conxaDir, dataDir, cleanup } = stageGate({ appSrc: process.argv[3], execution: BROKEN_EXECUTION });

const child = spawn(exe, [], {
  cwd: conxaDir,
  env: { ...process.env, CONXA_DIR: conxaDir, CONXA_DATA_DIR: dataDir,
    CONXA_SKIP_SELF_UPDATE: "1", CONXA_MAX_RECOVERY_TIER: "4" },
  stdio: ["pipe", "pipe", "pipe"],
});
let buf = "", stderrTail = [];
const pending = new Map();
let nextId = 1;
child.stderr.on("data", d => { stderrTail.push(d.toString()); if (stderrTail.length > 60) stderrTail = stderrTail.slice(-60); });
child.stdout.on("data", d => {
  buf += d.toString(); let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch (_) { continue; }
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  }
});
const send = (method, params) => {
  const id = nextId++;
  const p = new Promise((res, rej) => {
    pending.set(id, res);
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error(`timeout: ${method}`)); } }, 180000);
  });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return p;
};
function done(code, msg) {
  if (msg) console.log(msg);
  if (code && stderrTail.length) console.log("runtime stderr tail:\n" + stderrTail.slice(-20).join(""));
  try { child.kill(); } catch (_) {}
  cleanup();
  process.exit(code);
}

// The "agent": from the armed recovery request, read the numbered element list and nominate the button by its number.
function agentPickCandidate(text) {
  const list = text.split("Interactive elements NOW")[1] || "";
  const m = list.match(/^\[(\d+)\].*gate-btn/m);
  return m ? Number(m[1]) : null;
}

(async () => {
  try {
    await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "loop", version: "1" } });

    // 1. Initial run — the broken step fails and the runtime returns a recovery request.
    const r1 = await send("tools/call", { name: "execute_skill",
      arguments: { skill: "gate-skill", workspace_id: "gate", inputs: { fixture_url: FIXTURE_URL }, watch: false } });
    const text1 = ((r1.result && r1.result.content) || []).filter(c => c.type === "text").map(c => c.text).join("\n");
    if (/^Done\./m.test(text1)) return done(1, "not ok - step unexpectedly succeeded; broken fixture did not fail");
    if (!/Interactive elements NOW/.test(text1)) return done(1, `not ok - no agent recovery request:\n${text1.slice(0, 500)}`);
    console.log("ok - initial run failed and returned an armed agent recovery request");

    // 2. Agent picks the element from the numbered list in the recovery request.
    const candidate = agentPickCandidate(text1);
    if (candidate === null) return done(1, `not ok - the button is not in the element list:\n${text1.slice(-1500)}`);
    console.log(`ok - agent nominated element ${candidate}`);

    // 3. Resume with the override — the closing edge. Must heal and reach "Done."
    const r2 = await send("tools/call", { name: "execute_skill",
      arguments: { skill: "gate-skill", workspace_id: "gate", inputs: { fixture_url: FIXTURE_URL },
        resume_from: 2, step_overrides: { "2": { candidate_index: candidate, confidence: 0.9, why: "the only button" } }, watch: false } });
    const text2 = ((r2.result && r2.result.content) || []).filter(c => c.type === "text").map(c => c.text).join("\n");
    if (/^Done\./m.test(text2)) {
      console.log("ok - resume with agent override healed the step and reached 'Done.'");
      return done(0, "# COMPLETE LOOP VERIFIED: Claude → Runtime → Browser → Recovery → Success");
    }
    return done(1, `not ok - resume did NOT reach 'Done.':\n${text2.slice(0, 700)}`);
  } catch (e) {
    return done(1, `not ok - ${e.message}`);
  }
})();
