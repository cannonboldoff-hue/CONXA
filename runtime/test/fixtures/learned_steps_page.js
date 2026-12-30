"use strict";
// Rule 4 (owner, 2026-12-26): what a watching person does during a hand-over is recorded with the recorder's own page
// script, they say how often it applies, and later runs do the same. Nothing is pressed that nobody asked for, or twice.
// The page and the person that the four test_learned_steps*.js files share; they are apart so that they run side by side.
const fs = require("fs");
const os = require("os");
const path = require("path");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-learned-"));
process.env.CONXA_DIR = TMP;
process.env.CONXA_DATA_DIR = TMP;
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";
process.env.CONXA_HANDOVER_INCALL_MS = "20000";
process.env.CONXA_RECORDER_BRIDGE = path.join(TMP, "bridge.js");
fs.writeFileSync(process.env.CONXA_RECORDER_BRIDGE, "window.__SKILL_CAPTURE_PROFILE__ = {};\n"
  + fs.readFileSync(path.join(__dirname, "../../../conxa-builder/python/conxa_compile/recorder/bridge.js"), "utf8"));
const test = require("node:test");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");
const learned = require("../../app/popups/learned_steps");
const { signatureOf } = require("../../app/popups/popup_memory");
const { printed } = require("../../app/popups/dismiss_patterns");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

const click = (name, over = {}) => ({ type: "click", source_step_key: name, intent: name, selector: `internal:role=button[name="${name}"]`, validation: { assertions: [] }, ...over, identity_bundle: {
  signals: [{ engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", inner_text: name }, frame_chain: [], shadow_path: [] } });
const COVER = "position:fixed;inset:0;background:#fff;padding-top:80px";
// A popup with one button that cannot be undone: only the person may answer it, on the page.
const popup = (title, buttons = "<button data-x>Pay fee</button><button data-x>Later</button>", box = "") =>
  `<div data-p role="dialog" aria-modal="true" style="${COVER}"><h2>${title}</h2>${box}${buttons}</div>`;
const PAGE = (extra, script = "") => `<button onclick="did('send')">Send</button><button onclick="did('next')">Next</button>${extra}<script>
  window.log = []; window.did = (what) => log.push(what);
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-x]"); if (b) { did("popup:" + b.innerText); b.closest("[data-p]").remove(); } });
  ${script}</script>`;

async function run(html, steps, { person = null, watched = true, have = [], inputs = {}, frame = "" } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("http://desk.test/**", (r) => r.fulfill({ contentType: "text/html", body: r.request().url().endsWith("/inner") ? frame : html }));
  const kept = [];
  let error = null;
  const given = { ...inputs };
  let result = null;
  const running = runPlan(page, [{ type: "navigate", url: "http://desk.test/" }, ...structuredClone(steps)], given, 0, "learned",
    { downloadQueue: [], dialogQueue: [], answerPopups: watched, learned: learned.usable(have), keepLearned: (seen) => kept.push(seen), context })
    .then((r) => { result = r; }).catch((e) => { error = e; });
  // A person who cannot go on (a wait that ran out) fails the test; the run is ended too, or its open hand-over keeps this
  // file from ever finishing.
  const stuck = person ? await person(page).then(() => null, (e) => e) : null;
  if (stuck) await context.close();
  await running;
  if (error && error.armed) await error.armed.disarm(); // parked: the engine would keep it open for the person
  if (stuck) throw stuck;
  const log = await page.evaluate(() => window.log);
  await context.close();
  return { error, log, kept, inputs: given, warnings: (result && result.warnings) || [] };
}
const bar = (page, name) => page.locator("#__conxa_handover_banner__").getByRole("button", { name }).click({ timeout: 15000 });
const press = (page, name) => page.getByRole("dialog").getByRole("button", { name }).click();
const pay = (often, confirm) => async (page) => {
  await page.locator("#__conxa_handover_banner__").waitFor();
  await press(page, "Pay fee");
  await bar(page, "Done");
  await bar(page, often);
  if (confirm) await bar(page, confirm);
};
const sigOf = async (html) => {
  const page = await browser.newPage();
  await page.setContent(html);
  const probe = await page.evaluate(require("../../app/page_scripts").dialogProbe, true);
  await page.close();
  return signatureOf(printed(probe)); // as run/page_watch.js::observeDialog reads it
};
const waitBar = (page) => page.locator("#__conxa_handover_banner__").waitFor();

module.exports = { click, popup, PAGE, run, bar, press, pay, sigOf, waitBar };
