"use strict";
// PG-22, PG-60 (docs/testing/22-PILOT-GATE-RESULTS.md) on stand-in pages with OrangeHRM's and Salesforce's own markup.
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-batch-f-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

async function run(html, step, { inputs = {}, watched = true } = {}) {
  const page = await (await browser.newContext()).newPage();
  await page.setContent(html);
  let error = null;
  await runPlan(page, [structuredClone(step)], { ...inputs }, 0, "batch-f", { downloadQueue: [], dialogQueue: [], answerPopups: watched }).catch((e) => { error = e; });
  const typed = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("input")].filter((i) => i.value).map((i) => [i.dataset.t, i.value])));
  const picked = await page.evaluate(() => window.p || []);
  await page.context().close();
  return { error, typed, picked };
}

// ── OrangeHRM: the caption and the box are siblings inside a wrapper, and nothing ties them (no `for`, no id). ──
const group = (caption, t, hint = "") => `<div class="oxd-input-group"><div class="oxd-input-group__label-wrapper"><label class="oxd-label">${caption}</label></div><div>${
  hint.includes("-") ? `<div class="oxd-date-wrapper"><div class="oxd-date-input"><input class="oxd-input" data-t="${t}" placeholder="${hint}"><i>c</i></div></div>` : `<input class="oxd-input" data-t="${t}" placeholder="${hint}">`}</div></div>`;
const NAMES = `<div class="oxd-input-group"><div><label>Employee Full Name</label></div><div>${["First", "Middle", "Last"].map((n) => `<div><div></div><div><input class="oxd-input" data-t="${n}" placeholder="${n} Name"></div></div>`).join("")}</div></div>`;
const form = (...groups) => `<form><h6>Personal Details</h6>${groups.join("")}</form>`;
const box = (label, placeholder = "", over = {}) => ({ type: "fill", intent: `type ${label}`, value: "X-1", validation: { assertions: [] }, ...over, identity_bundle: {
  signals: [...(placeholder ? [{ engine: "role", selector: `internal:role=textbox[name="${placeholder}"]`, durability: 0.9 }] : []),
    { engine: "css", selector: "input.oxd-input", durability: 0.3 }],
  fingerprint: { role: "textbox", tag: "input", placeholder, label_text: label, label_tied: false, section_heading: "Personal Details" }, frame_chain: [], shadow_path: [] } });
const DOB = (over) => box("Date of Birth", "yyyy-dd-mm", { value: "1990-12-05", ...over });

test("PG-60: a date box that no longer says how it wants the date is not settled by its caption", async () => {
  const { error, typed } = await run(form(group("Other Id", "other"), group("Date of Birth", "dob")), DOB(), { watched: false });
  assert.ok(error);
  assert.deepStrictEqual(typed, {});
});

test("PG-60: a date box whose hint reads another order stops: no question, nothing typed, and the reason when it is the one box", async () => {
  const many = await run(form(NAMES, group("Other Id", "other"), group("Date of Birth", "dob", "yyyy-mm-dd")), DOB());
  assert.ok(many.error && !many.error.forkPause, String(many.error && many.error.message));
  const { error, typed } = await run(form(group("Date of Birth", "dob", "yyyy-mm-dd")), DOB());
  assert.ok(error && !error.forkPause);
  assert.match(error.message, /"Date of Birth" now asks for "yyyy-mm-dd"; it was "yyyy-dd-mm"/);
  assert.deepStrictEqual([many.typed, typed], [{}, {}]);
});

test("PG-59 is still open: boxes with no linked label stop the step, nothing is typed", async () => {
  const { error, typed } = await run(form(group("Employee Id", "id"), group("Driver's License Number", "license")), box("Driver's License Number"));
  assert.ok(error);
  assert.deepStrictEqual(typed, {});
});

test("PG-60: a date box in the recorded order is filled, also when only its hint's letters are large now", async () => {
  for (const hint of ["yyyy-dd-mm", "YYYY-DD-MM"]) {
    const { error, typed } = await run(form(NAMES, group("Date of Birth", "dob", hint)), DOB());
    assert.ifError(error);
    assert.deepStrictEqual(typed, { dob: "1990-12-05" });
  }
});

test("PG-60: name boxes are never offered for a date box that is not there", async () => {
  for (const html of [form(NAMES, group("Other Id", "other")), form(NAMES), form(group("Nickname", "nick", "Nickname"))]) {
    const { error, typed } = await run(html, DOB());
    assert.ok(error && !error.forkPause, String(error && error.message));
    assert.deepStrictEqual(typed, {});
  }
});

// ── Salesforce: the words typed are fixed, and the list also has a "Search ..." row that repeats them. ──
const option = (words) => `<li role="option" onclick="(window.p = window.p || []).push(this.innerText.replace(/\\s+/g, ' '))">${words}</li>`;
const SEARCH = 'Search Contacts "QA-Pilot" in Contacts';
const LEAD = "<div>QA-Pilot Lead</div><div>QA- Pilot Co</div>";
const list = (...rows) => `<ul role="listbox">${rows.map(option).join("")}</ul>`;
const contact = (over = {}) => ({ type: "click", intent: "pick the contact", validation: { assertions: [] }, handler_hints: { suggestion_input: "", suggestion_text: "", suggestion_after_typed: false }, ...over,
  identity_bundle: { signals: [{ engine: "role", selector: 'internal:role=option[name="QA-Pilot Lead QA- Pilot Co"]', durability: 0.95 }],
    fingerprint: { role: "option", tag: "li", inner_text: "QA-Pilot Lead QA- Pilot Co" }, frame_chain: [], shadow_path: [] },
  entity_binding: { container_selector: '[role="option"]', identifier: "QA-Pilot", source: "literal", confirmed: true, match: "contains", self_target: true, ...(over.entity_binding || {}) } });

test("PG-22: of several rows that hold the fixed words, the row picked while recording is pressed", async () => {
  const { error, picked } = await run(list(SEARCH, LEAD), contact(), { watched: false });
  assert.ifError(error);
  assert.deepStrictEqual(picked, ["QA-Pilot Lead QA- Pilot Co"]);
});

test("PG-22: the recorded row is not there: a watched run asks which, an unattended one stops, nothing is pressed", async () => {
  const html = list(SEARCH, "QA-Pilot Buyer", "Another person");
  const asked = await run(html, contact());
  assert.ok(asked.error && asked.error.forkPause, String(asked.error && asked.error.message));
  assert.deepStrictEqual(asked.error.info.choices.map((c) => c.label), [SEARCH, "QA-Pilot Buyer", "None of these, stop the run"]);
  assert.strictEqual(asked.error.info.noMemory, true);
  const alone = await run(html, contact(), { watched: false });
  assert.ok(alone.error && !alone.error.forkPause);
  const final = await run(html, contact({ destructive: true }));
  assert.ok(final.error && !final.error.forkPause, "a step that cannot be undone never asks");
  assert.deepStrictEqual([asked.picked, alone.picked, final.picked], [[], [], []]);
  const answered = await run(html, contact(), { inputs: { __pick_choice_0: "QA-Pilot Buyer" } });
  assert.ifError(answered.error);
  assert.deepStrictEqual(answered.picked, ["QA-Pilot Buyer"]);
});

// Review, 2026-12-27: the words of something inside a row are not the row's; and the recorded row is no answer for a
// step that cannot be undone, or when the words typed come from an input.
test("PG-22: the recorded words settle it only when the row itself was clicked", async () => {
  const link = contact({ entity_binding: { container_selector: '[role="listbox"] > li', identifier: "QA" } });
  Object.assign(link.identity_bundle.fingerprint, { role: "link", tag: "a", inner_text: "QA-Pilot" });
  const input = contact({ handler_hints: { suggestion_input: "who" } });
  for (const [html, step] of [[list("<a>QA-Pilot</a> <i>Lead</i>", "QA-Pilot"), link], [list(SEARCH, LEAD), contact({ destructive: true })], [list("QA-Pilot Buyer", LEAD), input]]) {
    const { error, picked } = await run(html, step, { watched: false, inputs: { who: "QA-Pilot Buyer" } });
    assert.ok(error);
    assert.deepStrictEqual(picked, []);
  }
});

test("PG-22: a row nobody can see is not offered", async () => {
  const html = list(SEARCH, "QA-Pilot Buyer") + '<ul role="listbox" style="display:none"><li role="option">QA-Pilot Old</li></ul>';
  const { error } = await run(html, contact());
  assert.ok(error && error.forkPause, String(error && error.message));
  assert.deepStrictEqual(error.info.choices.map((c) => c.label), [SEARCH, "QA-Pilot Buyer", "None of these, stop the run"]);
});

test("PG-22: rows that read the same cannot be asked about, and an answer that is no longer there presses nothing", async () => {
  const twins = await run(list("QA-Pilot Buyer", "QA-Pilot Buyer"), contact());
  assert.ok(twins.error && !twins.error.forkPause);
  const gone = await run(list(SEARCH, "QA-Pilot Buyer"), contact(), { inputs: { __pick_choice_0: "QA-Pilot Seller" } });
  assert.ok(gone.error && !gone.error.forkPause);
  assert.deepStrictEqual([twins.picked, gone.picked], [[], []]);
});

test("PG-22: words that come from the run's own input are never settled by the recorded row", async () => {
  const step = contact({ handler_hints: { suggestion_input: "who" }, entity_binding: { identifier: "{{who}}", source: "input" } });
  const { error, picked } = await run(list(SEARCH, LEAD), step, { inputs: { who: "QA-Pilot" } });
  assert.ok(error && error.forkPause, String(error && error.message));
  assert.deepStrictEqual(picked, []);
  const plain = { ...contact({ handler_hints: { suggestion_input: "who" } }) }; // the same pick with nothing confirmed
  delete plain.entity_binding;
  const asked = await run(list(SEARCH, LEAD), plain, { inputs: { who: "QA-Pilot" } });
  assert.ok(asked.error && asked.error.forkPause, String(asked.error && asked.error.message));
  const said = await run(list(SEARCH, LEAD), plain, { inputs: { who: "QA-Pilot", __pick_choice_0: "QA-Pilot Lead QA- Pilot Co" } });
  assert.ifError(said.error);
  assert.deepStrictEqual(said.picked, ["QA-Pilot Lead QA- Pilot Co"]);
});
