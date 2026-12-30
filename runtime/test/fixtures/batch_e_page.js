"use strict";
// The page, its popups and the person that test_pilot_batch_e.js and test_same_popup_and_short_line.js share.
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-batch-e-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "2500";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";
process.env.CONXA_HANDOVER_INCALL_MS = "20000";
process.env.CONXA_RECORDER_BRIDGE = path.join(process.env.CONXA_DIR, "bridge.js");
fs.writeFileSync(process.env.CONXA_RECORDER_BRIDGE, "window.__SKILL_CAPTURE_PROFILE__ = {};\n"
  + fs.readFileSync(path.join(__dirname, "../../../conxa-builder/python/conxa_compile/recorder/bridge.js"), "utf8"));
const test = require("node:test");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");
const learned = require("../../app/popups/learned_steps");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

const bundle = (role, name) => ({ signals: [{ engine: "role", selector: `internal:role=${role}[name="${name}"]`, durability: 0.9 }],
  fingerprint: role === "button" ? { role, tag: "button", inner_text: name } : { role, tag: "input", aria_label: name }, frame_chain: [], shadow_path: [] });
const click = (name, over = {}) => ({ type: "click", source_step_key: name, intent: name, selector: `internal:role=button[name="${name}"]`, validation: { assertions: [] }, identity_bundle: bundle("button", name), ...over });
const NAME_BOX = 'internal:role=textbox[name="Name"]';
const fill = (over = {}) => ({ type: "fill", source_step_key: "Name", intent: "Type the name", selector: NAME_BOX, value: "Asha", identity_bundle: bundle("textbox", "Name"),
  validation: { assertions: [{ type: "value_equals", target: NAME_BOX, expected: "Asha", required: true, timeout_ms: 400 }] }, ...over });
const layer = (title) => `<div data-p style="position:fixed;inset:0;z-index:9;background:#fff;padding-top:80px"><h2>${title}</h2><button data-x>Got the hours</button></div>`;
const PAGE = (extra, script = "") => `<label>Name <input aria-label="Name"></label><button onclick="did('send')">Send</button><button onclick="did('next')">Next</button>${extra}<script>
  window.log = []; window.did = (what) => log.push(what);
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-x]"); if (b) { did("popup:" + b.innerText); b.closest("[data-p]").remove(); } });
  ${script}</script>`;
// While the popup is up the page empties the box: what was typed does not stay.
const EMPTIES = `document.querySelector("input").addEventListener("input", (e) => { if (document.querySelector("[data-p]")) e.target.value = ""; });`;

async function run(html, steps, { person = null, watched = true, have = [] } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("http://desk.test/**", (r) => r.fulfill({ contentType: "text/html", body: html }));
  const kept = [];
  const phases = [];
  let error = null;
  let result = null;
  const plan = [{ type: "navigate", url: "http://desk.test/" }, ...structuredClone(steps)];
  const running = runPlan(page, plan, {}, 0, "batch-e", { downloadQueue: [], dialogQueue: [], answerPopups: watched, learned: learned.usable(have),
    keepLearned: (seen) => kept.push(seen), context, onPhase: (phase, extra) => phases.push({ phase, ...extra }), onStep: (i) => phases.push({ phase: `step_${i}_${plan[i].type}_start` }) })
    .then((r) => { result = r; }).catch((e) => { error = e; });
  // A person who cannot go on (a wait that ran out) fails the test; the run is ended too, or its open hand-over keeps this
  // file from ever finishing.
  const stuck = person ? await person(page, phases).then(() => null, (e) => e) : null;
  if (stuck) await context.close();
  await running;
  if (error && error.armed) await error.armed.disarm(); // parked: the engine would keep it open for the person
  if (stuck) throw stuck;
  const out = await page.evaluate(() => ({ log: window.log, name: document.querySelector("input").value }));
  await context.close();
  const step = result && result.proof && result.proof.steps[1];
  return { error, kept, phases, proof: step && step.verdict, warnings: (result && result.warnings) || [], ...out };
}
const bar = (page, name) => page.locator("#__conxa_handover_banner__").getByRole("button", { name }).click({ timeout: 20000 });
const deal = (often) => async (page) => {
  await page.locator("#__conxa_handover_banner__").waitFor({ timeout: 20000 });
  await page.locator("[data-x]").click();
  await bar(page, "Done");
  await bar(page, often);
};

module.exports = { openPage: () => browser.newPage(), bundle, click, fill, layer, PAGE, EMPTIES, run, bar, deal };
