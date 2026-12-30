"use strict";
// EXEC-28 / EXEC-31: a renamed element heals at Tier 2 with no model, from what still surrounds it, and only then.
// Real headless Chromium against the two runbook fixtures, because the candidate descriptors come from the live DOM.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-landmark-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";

const { chromium } = require("playwright");
const { recoverStep, landmarkRole } = require("../../app/recovery/cascade");
const { resolveStep } = require("../../app/resolution");
const { RECOVERY_LOG } = require("../../app/recovery/recovery_log");

const FIXTURES = path.resolve(__dirname, "../../../docs/testing/fixtures");
const fixture = (name, query) => `${pathToFileURL(path.join(FIXTURES, name)).href}?${query}`;

const MUTATOR_STEP = {
  type: "click",
  identity_bundle: {
    signals: [
      { engine: "role", selector: 'internal:role=button[name="Go"]', durability: 0.9 },
      { engine: "css-id", selector: "#tgt-go", durability: 0.43 },
    ],
    fingerprint: { role: "button", tag: "button", inner_text: "Go", element_id: "tgt-go", input_type: "button",
      section_heading: "Shapeshifter" },
  },
};

function tracker() {
  const events = [];
  return { events, emit(name, fields) { events.push({ name, ...fields }); } };
}

const logged = () => fs.existsSync(RECOVERY_LOG)
  ? fs.readFileSync(RECOVERY_LOG, "utf8").split("\n").filter(Boolean).map(JSON.parse) : [];

async function recover(page, step, flags = { resolveMiss: true }) {
  fs.rmSync(RECOVERY_LOG, { force: true });
  const t = tracker();
  const err = Object.assign(new Error("Element not found (resolve miss)"), flags);
  const result = await recoverStep(page, step, {}, "s", 0, step.selector || "#tgt-go", t, err);
  return { result, tracker: t, events: logged().map(e => e.event) };
}

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

async function open(url) {
  const page = await browser.newPage();
  await page.goto(url);
  return page;
}

// LFB-021 (owner, 2026-12-06): a name that keeps no word of the old one is a different button, so it is not taken.
test("a button renamed to something else entirely is not taken, whatever its heading", async () => {
  const page = await open(fixture("mutator.html", "renamed=1"));
  await assert.rejects(() => resolveStep(page, MUTATOR_STEP, {}), (e) => e.resolveMiss === true,
    "every recorded signal must be dead, or this proves nothing");
  const { result } = await recover(page, MUTATOR_STEP);
  assert.strictEqual(result, false);
  assert.strictEqual(await page.locator("#out").isVisible(), false, "nothing was clicked");
  await page.close();
});

const DETAILS_STEP = {
  type: "click",
  anchors: [{ text: "3 items in basket", priority: 1 }],
  identity_bundle: {
    signals: [
      { engine: "testid", selector: 'internal:testid=[data-testid="details-btn"]', durability: 0.95 },
      { engine: "role", selector: 'internal:role=button[name="Show details"]', durability: 0.9 },
      { engine: "css-id", selector: "#details-btn", durability: 0.43 },
    ],
    fingerprint: { role: "button", tag: "button", inner_text: "Show details", aria_label: "Show details",
      element_id: "details-btn", data_testid: "details-btn", section_heading: "Order summary" },
  },
};

// ASK-BELOW-90 (owner OD-2, 2026-12-06): a renamed element is never healed silently. It is offered as a question
// (step._doubt); once the person has answered, the same step heals with exactly one click.
test("the runbook's t2w variant is offered as a question, then heals once answered, one click on the target", async () => {
  const page = await open(fixture("recovery-fixture.html", "v=t2w"));
  const step = { ...DETAILS_STEP };
  const asked = await recover(page, step);
  assert.strictEqual(asked.result, false);
  assert.ok(step._doubt.candidates[0].name, "the new label is offered");
  assert.doesNotMatch(await page.locator("#clicklog").innerText(), /target/, "nothing was clicked");
  const { result, events } = await recover(page, { ...DETAILS_STEP, _element_answer: step._doubt.candidates[0].name });
  assert.deepStrictEqual(result, { tier: "L2", method: "landmark" });
  assert.ok(events.includes("tier2_landmark"));
  assert.match(await page.locator("#clicklog").innerText(), /\n\s*target$/);
  await page.close();
});

test("the runbook's t2l variant, renamed with no word kept, is left alone", async () => {
  const page = await open(fixture("recovery-fixture.html", "v=t2l"));
  const { result } = await recover(page, DETAILS_STEP);
  assert.strictEqual(result, false);
  assert.doesNotMatch(await page.locator("#clicklog").innerText(), /target/);
  await page.close();
});

test("a renamed button on a step that cannot be undone still halts, untouched", async () => {
  const page = await open(fixture("mutator.html", "renamed=1"));
  const { result, tracker: t, events } = await recover(page, { ...MUTATOR_STEP, destructive: true });
  assert.strictEqual(result, false);
  assert.ok(events.includes("destructive_recovery_halted"));
  assert.ok(!events.includes("tier2_landmark"));
  assert.ok(t.events.some(e => e.name === "rec_halt" && e.why === "destructive"));
  assert.strictEqual(await page.locator("#out").isVisible(), false);
  await page.close();
});

async function clicksOn(html, step = MUTATOR_STEP, flags) {
  const page = await browser.newPage();
  await page.setContent(`${html}<script>window.n=0;document.addEventListener("click",()=>window.n++)</script>`);
  const { result, events } = await recover(page, step, flags);
  const n = await page.evaluate(() => window.n);
  await page.close();
  return { result, events, n };
}

const reportStep = { type: "click", identity_bundle: {
  signals: [{ engine: "role", selector: 'internal:role=button[name="Show report"]', durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", inner_text: "Show report", section_heading: "Reports", label_text: "Client name" },
} };
const section = (button) => `<h2>Reports</h2><label>Client name <input></label><button type=button>${button}</button>`;

test("the only other button in the section is never taken for the one that is gone", async () => {
  for (const other of ["Close my account", "Delete report"]) {
    const r = await clicksOn(section(other), reportStep);
    assert.strictEqual(r.result, false, other);
    assert.strictEqual(r.n, 0, other);
  }
});

test("a button renamed but keeping a word of its name is offered as a question, then heals once answered, one click", async () => {
  const step = { ...reportStep };
  const first = await clicksOn(section("Show full report"), step);
  assert.strictEqual(first.result, false);
  assert.strictEqual(first.n, 0);
  assert.strictEqual(step._doubt.candidates[0].name, "Show full report");
  const r = await clicksOn(section("Show full report"), { ...reportStep, _element_answer: "Show full report" });
  assert.deepStrictEqual(r.result, { tier: "L2", method: "landmark" });
  assert.strictEqual(r.n, 1);
});

test("two look-alikes in the same section: no click", async () => {
  const r = await clicksOn("<h1>Shapeshifter</h1><button type=button>Dispatch</button><button type=button>Forward</button>");
  assert.strictEqual(r.result, false);
  assert.strictEqual(r.n, 0);
});

test("a lone button that shares nothing but its kind is not taken", async () => {
  const r = await clicksOn("<h1>Something else</h1><button type=button>Dispatch</button>");
  assert.strictEqual(r.result, false);
  assert.strictEqual(r.n, 0);
});

test("a button carrying a different test id is a different element", async () => {
  const step = { ...MUTATOR_STEP, identity_bundle: { ...MUTATOR_STEP.identity_bundle,
    fingerprint: { ...MUTATOR_STEP.identity_bundle.fingerprint, data_testid: "go" } } };
  const r = await clicksOn("<h1>Shapeshifter</h1><button type=button data-testid=delete>Remove</button>", step);
  assert.strictEqual(r.result, false);
  assert.strictEqual(r.n, 0);
});

test("too many of one kind to be sure none is hidden from view: refused", async () => {
  const many = "<h2>Other</h2>" + "<button type=button>x</button>".repeat(40)
    + "<h1>Shapeshifter</h1><button type=button>Dispatch</button>";
  const r = await clicksOn(many);
  assert.strictEqual(r.result, false);
  assert.strictEqual(r.n, 0);
});

test("only a not-found element is searched for: an ambiguous match or a failed check is not", async () => {
  for (const flags of [{ ambiguous: true }, { verifyFail: true }]) {
    const r = await clicksOn("<h1>Shapeshifter</h1><button type=button>Dispatch</button>", MUTATOR_STEP, flags);
    assert.ok(!r.events.includes("tier2_landmark"), JSON.stringify(flags));
    assert.strictEqual(r.n, 0);
  }
});

test("a click that did nothing: no name re-search, and no search inside popup boxes that are not there", async () => {
  const step = { ...MUTATOR_STEP, selector: "#b",
    validation: { assertions: [{ type: "selector_present", target: "#done", required: true, timeout_ms: 300 }] } };
  const r = await clicksOn("<h1>Shapeshifter</h1><button id=b type=button>Go</button>", step, { verifyFail: true });
  assert.strictEqual(r.result, false);
  assert.strictEqual(r.n, 1, "only the plain retry clicks it again");
  assert.ok(r.events.includes("stage_skipped"));
});

test("a popup box that is on screen is still searched", async () => {
  const page = await browser.newPage();
  await page.setContent(`<div role="dialog"><button id=b type=button onclick="window.n=(window.n||0)+1">Go</button></div>
    <div class="modal" style="display:none"></div>`);
  const t = tracker();
  const { recoverWithDialogScope } = require("../../app/recovery/cascade");
  assert.strictEqual(await recoverWithDialogScope(page, { type: "click", identity_bundle: { fingerprint: { role: "button", tag: "button", inner_text: "Go" } } }, {}, "s", 0, "#b", t), true);
  assert.strictEqual(await page.evaluate(() => window.n), 1);
  await page.close();
});

test("landmarkRole: the ARIA role, else the tag's own, else nothing to search by", () => {
  assert.strictEqual(landmarkRole({ role: "menuitem", tag: "div" }), "menuitem");
  assert.strictEqual(landmarkRole({ role: "a", tag: "a" }), "link");
  assert.strictEqual(landmarkRole({ role: "input", tag: "input", input_type: "checkbox" }), "checkbox");
  assert.strictEqual(landmarkRole({ role: "div", tag: "div" }), null);
  assert.strictEqual(landmarkRole({ tag: "input", input_type: "password" }), null);
});
