"use strict";
// End-to-end proof of the recovery-tier CEILING through the real packed host exe + MCP.
//
// Stages a skill whose click step cannot be resolved by any zero-token tier (bad signals,
// no fallbacks), then drives it twice:
//   • CONXA_MAX_RECOVERY_TIER=2 (Build Studio) → deterministic terminal failure: text says
//     "Recovery ceiling Tier 2", and there is NO agent-recovery payload (no digest, no
//     step_overrides protocol, no screenshot).
//   • CONXA_MAX_RECOVERY_TIER=4 (Claude/MCP)   → the ARMED agent round, in ONE payload: the
//     ranked candidate digest, the step_overrides protocol, and screenshots. Since the 2026-09
//     redesign there is no text-only first round to escalate from — round one carries
//     everything (see docs/TRD.md §11.1), so ceiling 3 behaves identically to ceiling 4.
//
// Usage: node gate_recovery_ceiling.js <path-to-host-exe> [app-layer-dir]
//   Env: PLAYWRIGHT_BROWSERS_PATH (installed chromium) — required.
// Exit 0 = both ceilings behave correctly.

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const { stageGate, FIXTURE_DIR } = require("../gate_stage");

const exe = process.argv[2] ? path.resolve(process.argv[2]) : "";
if (!exe || !fs.existsSync(exe)) { console.error(`host exe not found: ${exe}`); process.exit(2); }

const FIXTURE_URL = pathToFileURL(path.join(FIXTURE_DIR, "fixture.html")).href;

// A skill that navigates to the fixture (succeeds) then tries to click an element that does
// not exist and carries no fallback identity — so the zero-token cascade is genuinely exhausted.
const BROKEN_EXECUTION = [
  { type: "navigate", url: "{{fixture_url}}" },
  {
    type: "click",
    identity_bundle: {
      signals: [{ engine: "css", selector: "[data-testid=\"phantom-xyz\"]", durability: 0.95 }],
      fingerprint: { role: "button", aria_label: "Phantom Button XYZ", inner_text: "Phantom Button XYZ", data_testid: "phantom-xyz" },
      stable_hash: "", frame_chain: [],
    },
  },
];

function runOnce(ceiling) {
  const { conxaDir, dataDir, cleanup } = stageGate({ appSrc: process.argv[3], execution: BROKEN_EXECUTION });
  return new Promise((resolve) => {
    const child = spawn(exe, [], {
      cwd: conxaDir,
      env: { ...process.env, CONXA_DIR: conxaDir, CONXA_DATA_DIR: dataDir,
        CONXA_SKIP_SELF_UPDATE: "1", CONXA_MAX_RECOVERY_TIER: String(ceiling) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buf = "", stderrTail = [];
    const pending = new Map();
    let nextId = 1;
    child.stderr.on("data", d => { stderrTail.push(d.toString()); if (stderrTail.length > 40) stderrTail = stderrTail.slice(-40); });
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
    (async () => {
      try {
        await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "ceil", version: "1" } });
        const resp = await send("tools/call", { name: "execute_skill",
          arguments: { skill: "gate-skill", workspace_id: "gate", inputs: { fixture_url: FIXTURE_URL }, watch: false } });
        const content = (resp.result && resp.result.content) || [];
        const text = content.filter(c => c && c.type === "text").map(c => c.text).join("\n");
        const hasImage = content.some(c => c && c.type === "image");
        resolve({ text, hasImage, stderr: stderrTail.join("") });
      } catch (e) {
        resolve({ text: "", hasImage: false, error: e.message, stderr: stderrTail.join("") });
      } finally {
        try { child.kill(); } catch (_) {}
        cleanup();
      }
    })();
  });
}

(async () => {
  let fails = 0;
  const assert = (cond, label, ctx) => { if (cond) { console.log(`ok - ${label}`); } else { fails++; console.log(`not ok - ${label}`); if (ctx) console.log("   " + ctx.slice(0, 400)); } };

  console.log("# ceiling 2 (Build Studio — deterministic, no agent recovery)");
  const t2 = await runOnce(2);
  assert(/Recovery ceiling Tier 2/.test(t2.text), "T2: response states the Tier 2 ceiling", t2.text || t2.stderr);
  assert(!/Interactive elements NOW/.test(t2.text), "T2: no candidate digest", t2.text);
  assert(!t2.hasImage, "T2: no screenshot / vision payload", t2.text);
  assert(!/step_overrides/.test(t2.text), "T2: no agent override protocol offered", t2.text);

  console.log("# ceiling 4 (Claude/MCP — one armed agent round)");
  const t4 = await runOnce(4);
  assert(/Self-healing recovery\. The deterministic cascade could not resolve/.test(t4.text),
    "T4: the armed agent round fires", t4.text || t4.stderr);
  assert(/Interactive elements NOW/.test(t4.text), "T4: includes the ranked candidate digest", t4.text);
  assert(/step_overrides/.test(t4.text), "T4: offers the step_overrides closing-edge protocol", t4.text);
  // The point of the redesign: the pictures arrive on the FIRST round, not a later one.
  assert(t4.hasImage, "T4: round one already carries screenshots", t4.text);

  console.log(`# pass ${8 - fails}\n# fail ${fails}`);
  process.exit(fails ? 1 : 0);
})();
