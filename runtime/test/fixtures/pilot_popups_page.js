"use strict";
// PG-42 (docs/testing/22-PILOT-GATE-RESULTS.md; owner, 2026-12-26): the run closes no popup by itself, cookie notices
// included. A person watching deals with it, a run nobody watches stops and names it. Only an advert's layer is moved away.
// The page and its popups that the three test_pilot_popups*.js files share; they are apart so that they run side by side.
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-popups-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";
process.env.CONXA_HANDOVER_INCALL_MS = "20000";
const test = require("node:test");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

const click = (name, over = {}) => ({ type: "click", selector: `internal:role=button[name="${name}"]`, validation: { assertions: [] }, ...over, identity_bundle: {
  signals: [{ engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", inner_text: name }, frame_chain: [], shadow_path: [] } });

// Every press and every close is written down, so the page itself says what the run did.
const PAGE = (popup, script = "") => `<button onclick="did('send')">Send</button>${popup}<script>
  window.log = []; window.did = (what) => log.push(what);
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-x]"); if (b) { did("popup:" + (b.ariaLabel || b.innerText)); b.closest("[data-p]").remove(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") did("escape"); });
  ${script}</script>`;
const COVER = "position:fixed;inset:0;background:#fff";
const cover = `style="${COVER}"`;
const b = (label) => `<button data-x>${label}</button>`;
const X = '<button data-x aria-label="Close">x</button>';
const dialog = (inner) => `<div data-p role="dialog" aria-modal="true" ${cover}>${inner}</div>`;
const layer = (inner) => `<div data-p ${cover}>${inner}</div>`;

async function run(html, steps, { watched = true, person = null, url = "http://desk.test/" } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("http://desk.test/**", (r) => r.fulfill({ contentType: "text/html", body: html }));
  await page.route(/doubleclick/, (r) => r.fulfill({ contentType: "text/html", body: "<button>Buy</button>" }));
  await page.route("http://slow.test/", () => {}); // never answers
  let error = null;
  const running = runPlan(page, [{ type: "navigate", url }, ...structuredClone(steps)], {}, 0, "popups",
    { downloadQueue: [], dialogQueue: [], answerPopups: watched, ...(person ? { context } : {}) }).catch((e) => { error = e; });
  if (person) await person(page);
  await running;
  const log = await page.evaluate(() => window.log);
  await context.close();
  return { error, log };
}

module.exports = { openPage: () => browser.newPage(), click, COVER, cover, b, X, dialog, layer, PAGE, run };
