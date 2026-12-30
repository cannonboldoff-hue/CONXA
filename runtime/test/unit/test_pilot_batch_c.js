"use strict";
// Pilot rehearsal, batch C (docs/testing/22-PILOT-GATE-RESULTS.md): PG-25, PG-27, PG-29, PG-32, on stand-in pages.
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-batch-c-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";
process.env.CONXA_DOWNLOAD_WAIT_MS = "4000";
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");
const { createActionGuard, guardDecision } = require("../../app/recovery/cascade");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

/** Runs one or more steps on `html`. -> { page, error }. `watched`: a person can be asked. */
async function run(html, steps, { inputs = {}, watched = true } = {}) {
  const page = await (await browser.newContext()).newPage();
  await page.setContent(html);
  let error = null;
  const done = await runPlan(page, structuredClone(steps), { ...inputs }, 0, "batch-c", { downloadQueue: [], dialogQueue: [], answerPopups: watched }).catch((e) => { error = e; });
  return { page, error, done };
}
const pressed = (page) => page.evaluate(() => document.title);

// A record page as HubSpot draws it: one "Add" per card, every one with the same test id.
const cards = (...headings) => headings.map((h, i) => `<section>${h ? `<h3>${h}</h3>` : ""}<button data-test-id="add" onclick="document.title='${i}'">Add</button></section>`).join("");
const add = (over = {}) => ({ type: "click", validation: { assertions: [] }, ...over, identity_bundle: {
  signals: [{ engine: "testid", selector: "internal:testid=[data-test-id=\"add\"]", durability: 0.35 },
    { engine: "role", selector: "internal:role=button[name=\"Add\"]", durability: 0.35 }],
  fingerprint: { role: "button", tag: "button", inner_text: "Add", data_testid: "add", input_type: "submit",
    anchor_phrases: ["Global toolbar"], section_heading: "Contacts (0)" }, frame_chain: [], shadow_path: [] } });

test("PG-25: the recorded card's own Add is pressed, though every card's Add has the same test id", async () => {
  const { page, error } = await run(cards("Companies (0)", "Contacts (0)", "Deals (0)"), [add()]);
  assert.ifError(error);
  assert.strictEqual(await pressed(page), "1");
});

test("PG-25: no card, or two cards, with the recorded heading: a watched run asks by heading, nothing is pressed", async () => {
  const { page, error } = await run(cards("Companies (0)", "Contacts (1)", "Deals (0)"), [add()]);
  assert.ok(error && error.forkPause, String(error && error.message));
  assert.deepStrictEqual(error.info.choices.map((c) => c.label).slice(0, 3),
    ['Add (under "Companies (0)")', 'Add (under "Contacts (1)")', 'Add (under "Deals (0)")']);
  assert.strictEqual(error.info.noMemory, true, "the answer names a place, so it is never used for another step");
  assert.strictEqual(await pressed(page), "");
  const answered = await run(cards("Companies (0)", "Contacts (1)", "Deals (0)"), [add()], { inputs: { __element_choice_0: 'Add (under "Contacts (1)")' } });
  assert.ifError(answered.error);
  assert.strictEqual(await pressed(answered.page), "1");
});

test("PG-25: it stops without a question when nobody watches, the cards cannot be told apart, or there are too many to list", async () => {
  for (const [html, opts] of [
    [cards("Companies (0)", "Contacts (1)"), { watched: false }],
    [cards("Contacts (0)", "Contacts (0)"), {}],
    [cards("Contacts (1)", ""), {}],                                // the second has the same last heading
    [cards(..."ABCDEFGHI"), {}],
  ]) {
    const { page, error } = await run(html, [add()], opts);
    assert.ok(error && !error.forkPause, html);
    assert.strictEqual(await pressed(page), "");
  }
});

test("PG-25: a step that cannot be undone still stops at look-alikes that share a test id", async () => {
  const { page, error } = await run(cards("Companies (0)", "Contacts (0)", "Deals (0)"), [add({ destructive: true })]);
  assert.ok(error && !error.forkPause);
  assert.strictEqual(await pressed(page), "");
});

// A panel's one toolbar button: "Close helper" while the panel is open, "Open helper" once it is closed.
const click = (name, testid, over = {}) => ({ type: "click", source_step_key: name, validation: { assertions: [] }, ...over, identity_bundle: {
  signals: [...(testid ? [{ engine: "testid", selector: `internal:testid=[data-test-id="${testid}"]`, durability: 0.99 }] : []),
    { engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", aria_label: name, inner_text: "Helper", data_testid: testid || "" }, frame_chain: [], shadow_path: [] } });
const panel = `<button data-test-id="helper" aria-label="Open helper" onclick="document.title+='opened '">Helper</button>
  <button onclick="document.title+='report'">Report</button>`;
const report = { ...click("Report"), identity_bundle: { ...click("Report").identity_bundle, fingerprint: { role: "button", tag: "button", inner_text: "Report" } } };

test("PG-27: a panel that is already closed: the question also offers to skip the step, for this run only", async () => {
  const { page, error } = await run(panel, [click("Close helper", "helper"), report]);
  assert.ok(error && error.forkPause, String(error && error.message));
  assert.deepStrictEqual(error.info.choices.map((c) => c.label), ["Open helper", "Skip this step and go on", "None of these, stop the run"]);
  assert.match(error.info.text, /already done/);
  assert.strictEqual(await pressed(page), "");
  const skip = error.info.choices[1].id;
  const skipped = await run(panel, [click("Close helper", "helper"), report], { inputs: { __element_choice_0: skip } });
  assert.ifError(skipped.error);
  assert.strictEqual(await pressed(skipped.page), "report");
  // It is on the page, under another name: the warning must not say it is gone.
  assert.deepStrictEqual(skipped.done.warnings.filter((w) => /skipped/.test(w)), ["Step 1 was skipped: you chose to skip it, because its button has another name now."]);
});

test("PG-27: no skip when the next step has nothing to act on, and no question at all for a step that cannot be undone", async () => {
  const alone = await run(panel, [click("Close helper", "helper"), click("Not here")]);
  assert.deepStrictEqual(alone.error.info.choices.map((c) => c.label), ["Open helper", "None of these, stop the run"]);
  for (const [step, opts] of [[click("Close helper", "helper", { destructive: true }), {}], [click("Close helper", "helper"), { watched: false }]]) {
    const { page, error } = await run(panel, [step, report], opts);
    assert.ok(error && !error.forkPause);
    assert.strictEqual(await pressed(page), "");
  }
});

// An export notice: a link that gives the file, on a site that sends data in the background. `script` runs in the page.
async function notice(script, { steps = [click("Export ready", "card", { source_step_key: "k-click" })] } = {}) {
  const asked = [];
  const server = http.createServer((q, r) => {
    if (q.url === "/") { r.writeHead(200, { "content-type": "text/html" }); r.end(`<ul id=l><li><a data-test-id=card aria-label="Export ready" href="/file">Export ready</a></li></ul><script>${script}</script>`); return; }
    asked.push(`${q.method} ${q.url}`);
    if (q.url === "/file") { r.writeHead(200, { "content-type": "text/csv", "content-disposition": "attachment; filename=a.csv" }); r.end("a,b"); return; }
    r.writeHead(204); r.end();
  });
  await new Promise((d) => server.listen(0, "127.0.0.1", d));
  const page = await (await browser.newContext({ acceptDownloads: false })).newPage();
  const downloadQueue = [];
  const file = path.join(process.env.CONXA_DIR, "a.csv");
  fs.writeFileSync(file, "a,b");
  page.on("download", () => downloadQueue.push(Promise.resolve({ path: file, filename: "a.csv" }))); // the save itself is not under test
  const inputs = {};
  const link = steps[0].identity_bundle;
  link.fingerprint = { ...link.fingerprint, role: "link", tag: "a", inner_text: "Export ready" };
  link.signals = link.signals.filter((s) => s.engine === "testid");
  let error = null;
  await runPlan(page, [{ type: "navigate", url: `http://127.0.0.1:${server.address().port}/` }, ...steps,
    { type: "download_observed", source_step_key: "k-file", value: JSON.stringify({ url: "http://x/file", suggested_filename: "a.csv" }) }],
  inputs, 0, "batch-c", { downloadQueue, dialogQueue: [], scheduled: true }).catch((e) => { error = e; });
  await page.close();
  server.closeAllConnections();
  server.close();
  return { error, asked: asked.filter((a) => a === "GET /file").length, saved: !!inputs.downloaded_file };
}
// The list is redrawn between finding the notice and pressing it: gone longer than a press waits, then back.
const REDRAWN = `let n = 0; Object.defineProperty(window, "__conxaClick", { get() {}, set() {
  if (n++) return; const html = l.innerHTML; l.innerHTML = ""; fetch("/seen", { method: "POST" }); setTimeout(() => { l.innerHTML = html; }, 1000); } });`;

test("PG-29: a notice that went away before it was pressed was not pressed: it is looked for again, and pressed once", async () => {
  for (const over of [{}, { destructive: true }]) {
    const { error, asked, saved } = await notice(REDRAWN, { steps: [click("Export ready", "card", { source_step_key: "k-click", ...over })] });
    if (!over.destructive) assert.ifError(error);
    assert.ok(asked <= 1);
    if (!over.destructive) assert.deepStrictEqual([asked, saved], [1, true]);
  }
});

test("PG-29: a press the page was slow to answer is proven by the file it gave, and is not made again", async () => {
  // The page is busy while the press is under way, so the press runs into its own time limit after it was sent.
  const busy = `document.querySelector("a").addEventListener("click", () => { fetch("/seen", { method: "POST" }); const t = Date.now(); while (Date.now() - t < 1500); });`;
  const ok = await notice(busy);
  assert.ifError(ok.error);
  assert.deepStrictEqual([ok.asked, ok.saved], [1, true]);
  // Sent, and no file came: it still stops, and is not pressed again.
  const none = await notice(busy.replace("() => {", "(e) => { e.preventDefault(); "));
  assert.ok(none.error);
  assert.match(none.error.message, /sent its data to the app/);
  // A check the step must meet still counts, file or not.
  const must = await notice(busy, { steps: [click("Export ready", "card", { source_step_key: "k-click",
    validation: { assertions: [{ type: "text_present", target: "Delivered", required: true, timeout_ms: 500 }] } })] });
  assert.ok(must.error);
  assert.strictEqual(must.asked, 1);
  // A step that cannot be undone is not proven by a file.
  const final = await notice(busy, { steps: [click("Export ready", "card", { source_step_key: "k-click", destructive: true })] });
  assert.ok(final.error);
  assert.strictEqual(final.asked, 1);
});

test("PG-32: the top row's own file is saved whatever it is called; none or several stop, and nothing else is pressed", async () => {
  // As built by parameterize.py::_follow_row_file. The test id and place now belong to another button.
  const save = { type: "click", validation: { assertions: [] }, name_pattern: "^\\s*Download\\ attachment\\ .+\\.\\w+\\s*$", identity_bundle: {
    signals: [{ engine: "testid", selector: "internal:testid=[data-test-id=\"tt\"]", durability: 0.96 }, { engine: "xpath", selector: "//button[1]", durability: 0.01 }],
    fingerprint: { role: "button", tag: "button", inner_text: "", aria_label: "Download attachment A.txt", data_testid: "tt" }, frame_chain: [], shadow_path: [] } };
  const page_ = (...names) => names.map((n, i) => `<button ${i ? "" : 'data-test-id="tt"'} aria-label="${n}" onclick="document.title='${n}'">x</button>`).join("");
  const other = await run(page_("Delete mail", "Preview attachment B.pdf", "Download attachment B.pdf"), [save]);
  assert.ifError(other.error);
  assert.strictEqual(await pressed(other.page), "Download attachment B.pdf");
  for (const names of [["Delete mail", "Download attachment help"], ["Delete mail", "Download attachment B.pdf", "Download attachment C.pdf"]]) {
    for (const watched of [true, false]) {
      const { page, error } = await run(page_(...names), [save], { watched });
      assert.ok(error, names.join());
      assert.strictEqual(await pressed(page), "");
    }
  }
});

// A button that sends data; `script` runs in the page. -> how often it was pressed, and how the run ended.
async function sending(script, { over = {}, hidden = false, work = "" } = {}) {
  let hits = 0;
  const server = http.createServer((q, r) => {
    if (q.url === "/do") hits++;
    if (q.url !== "/") { r.writeHead(204); r.end(); return; }
    r.writeHead(200, { "content-type": "text/html" });
    r.end(`<div id=l><button data-test-id=card ${hidden ? 'style="visibility:hidden"' : ""} onclick="fetch('/do', { method: 'POST' }); ${work}">Add line</button></div><script>${script}</script>`);
  });
  await new Promise((d) => server.listen(0, "127.0.0.1", d));
  const page = await (await browser.newContext()).newPage();
  const step = click("Add line", "card", { source_step_key: "k", ...over });
  step.identity_bundle.fingerprint = { ...step.identity_bundle.fingerprint, role: "button", tag: "button", inner_text: "Add line" };
  let error = null;
  await runPlan(page, [{ type: "navigate", url: `http://127.0.0.1:${server.address().port}/` }, step], {}, 0, "batch-c",
    { downloadQueue: [], dialogQueue: [] }).catch((e) => { error = e; });
  await page.waitForTimeout(1800); // a press still on its way would arrive now
  await page.close();
  server.closeAllConnections();
  server.close();
  return { hits, error };
}
// Gone when press number `at` (from 0) is about to be made, back after `ms`.
const redrawn = (at, ms) => `let n = 0; Object.defineProperty(window, "__conxaClick", { get() {}, set() {
  if (n++ !== ${at}) return; const html = l.innerHTML; l.innerHTML = ""; setTimeout(() => { l.innerHTML = html; }, ${ms}); } });`;
const BUSY = "const t = Date.now(); while (Date.now() - t < 1500);";

test("PG-29: looked for again after a press that was not made, then a press the page answers late: never pressed twice", async () => {
  const later = 'setTimeout(() => { document.querySelector("button").style.visibility = ""; }, 1500)';
  for (const destructive of [false, true]) {
    for (const [script, hidden] of [[redrawn(0, 1000), false], [redrawn(0, 2500), false], [later, true]]) {
      const { hits, error } = await sending(script, { hidden, work: BUSY, over: { destructive } });
      const at = `destructive=${destructive} hidden=${hidden} ${script}`;
      assert.strictEqual(hits, 1, at);
      assert.match(String(error && error.message), /sent its data to the app/, at);
    }
  }
});

test("PG-29: a button pressed several times that goes away part way: the run stops, and never starts over", async () => {
  const steps = { over: { type: "repeat_click", count: 3 } };
  const clean = await sending("", steps);
  assert.ifError(clean.error);
  assert.strictEqual(clean.hits, 3);
  for (const at of [1, 2]) {
    const { hits, error } = await sending(redrawn(at, 1000), steps);
    assert.strictEqual(hits, at);
    assert.ok(error && error.couldntConfirm, String(error && error.message));
  }
  // Gone before the first press: nothing was done yet, so all three are made.
  const first = await sending(redrawn(0, 1000), steps);
  assert.ifError(first.error);
  assert.strictEqual(first.hits, 3);
});

test("PG-25: a test id shared by look-alikes counts as before unless their sections tell them apart", async () => {
  const row = (name) => `<div><span>${name}</span><button data-test-id="edit" aria-label="Edit" onclick="document.title='${name}'"><svg width=10 height=10></svg></button></div>`;
  const edit = { type: "click", validation: { assertions: [] }, identity_bundle: {
    signals: [{ engine: "testid", selector: "internal:testid=[data-test-id=\"edit\"]", durability: 0.9 }],
    fingerprint: { role: "button", tag: "button", aria_label: "Edit", data_testid: "edit", input_type: "submit", anchor_phrases: ["Invoice 1"] }, frame_chain: [], shadow_path: [] } };
  // "Invoice 1" is gone; "Invoice 11" only looks like it.
  const { page, error } = await run(row("Invoice 11") + row("Invoice 2"), [edit]);
  assert.ok(error);
  assert.strictEqual(await pressed(page), "");
});

test("PG-29: recovery never presses again once a press may have acted and data was sent, whatever the step's check says", async () => {
  const page = await (await browser.newContext()).newPage();
  await page.setContent("<p>Nothing changed</p>");
  const missing = { type: "click", validation: { assertions: [{ type: "text_present", target: "Saved", required: true, timeout_ms: 100 }] } };
  for (const step of [missing, { type: "click", validation: { assertions: [] } }]) {
    const decide = (acted, sent) => guardDecision(page, step, {}, null, createActionGuard(step, { acted, sent: () => sent }));
    assert.strictEqual(await decide(true, true), "blocked");
    assert.strictEqual(await decide(true, false), "go");
    assert.strictEqual(await decide(false, true), "go", "the page sent it, not this step");
  }
});
