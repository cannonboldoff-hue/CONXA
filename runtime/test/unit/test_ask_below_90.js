"use strict";
// Owner 2026-12-06 (docs/archive/testing-history/12-ASK-BELOW-90-PLAN.md): what differs from the recording acts only at ACT_AT_SCORE;
// below it a watched run asks and every other run stops. Options here; elements are added in the same file below.
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-ask90-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";
const test = require("node:test");
const assert = require("node:assert");
const { ACT_AT_SCORE, nearScore, matchOption, tiedLabels } = require("../../app/popups/choice");
const { _resolveChoiceOption } = require("../../app/handlers");
const { mayAskPerson, askWhichOption } = require("../../app/run");

const opts = (...labels) => labels.map((label) => ({ label, value: label.toLowerCase().replace(/\W+/g, "_") }));
const o = (label) => ({ label, value: label.toLowerCase().replace(/\W+/g, "_") });

test("nearScore: same words 1, a near match its share, one slip all but one letter", () => {
  assert.strictEqual(ACT_AT_SCORE, 0.9);
  assert.strictEqual(nearScore("male", o("Male")), 1);
  assert.ok(Math.abs(nearScore("QR", o("QR Recent")) - 2 / 9) < 1e-9);
  assert.strictEqual(nearScore("Ltd Pvt", o("Pvt Ltd")), 1);
  assert.ok(nearScore("Maharastra", o("Maharashtra")) >= 0.9);
  assert.ok(nearScore("Recieved", o("Received")) < 0.9);
});

test("minScore: a near match under the bar is not picked, and no looser rung answers instead", () => {
  assert.strictEqual(matchOption("QR", opts("QR Recent", "Annual"), { minScore: ACT_AT_SCORE }), null);
  assert.strictEqual(matchOption("QR", opts("QR Recent", "Annual")).label, "QR Recent");     // without the bar, as before
  assert.strictEqual(matchOption("Maharastra", opts("Maharashtra", "Karnataka"), { minScore: ACT_AT_SCORE }).label, "Maharashtra");
  assert.strictEqual(matchOption("Ltd Pvt", opts("Pvt Ltd", "Other"), { minScore: ACT_AT_SCORE }), null);   // another order (MD-48b)
  assert.strictEqual(matchOption("male", opts("Male", "Female"), { minScore: ACT_AT_SCORE }).label, "Male");      // exact never asks
  assert.strictEqual(matchOption("Next", opts("Next →"), { strict: true, minScore: ACT_AT_SCORE }).label, "Next →");   // the arrow is not a word
});

const choice = (...labels) => ({ options: opts(...labels), kind: "select" });
const run = (value, labels, extra = {}) => {
  const step = { input_binding: "x", value, ...extra };
  try { return { ...(_resolveChoiceOption(step, {}, choice(...labels))), step }; } catch (e) { return { err: e, step }; }
};

test("a pick: an exact one acts, a near one under the bar is named for a question", () => {
  const near = run("QR", ["QR Recent", "Annual"]).err;
  assert.ok(near.badInput);
  assert.deepStrictEqual(near.tiedLabels, ["QR Recent"]);
  assert.strictEqual(near.pickNear, true);
  assert.match(near.message, /not in the list\. The closest is "QR Recent"/);
  const tie = run("QR", ["QR Recent", "QR Old", "Annual"]).err;
  assert.deepStrictEqual(tie.tiedLabels, ["QR Old", "QR Recent"]);
  assert.strictEqual(tie.pickNear, false);
  const none = run("27", ["2", "20"]).err;                      // OD-5: no candidate at all, stops with every option
  assert.ok(none.badInput && !none.tiedLabels);
  assert.strictEqual(run("qr", ["QR", "QR Recent"]).option.label, "QR");
  const slip = run("Maharastra", ["Maharashtra", "Karnataka"]);
  assert.strictEqual(slip.option.label, "Maharashtra");
  assert.match(slip.step._pick_note, /closest match/);
});

// MD-48b, owner 2026-12-25: the same words in another order can be the opposite choice.
test("typed words in another order than the recorded choice are never taken alone, only asked about", () => {
  const { matchOptions } = require("../../app/popups/choice");
  for (const [asked, label] of [["INR to USD", "USD to INR"], ["Sharma Rahul", "Rahul Sharma"], ["Sharma, Rahul", "Rahul Sharma"], ["1 May", "May 1"]]) {
    const { err, step } = run(asked, [label, "Other"]);
    assert.ok(err && err.badInput, `${asked} took ${label}`);
    assert.deepStrictEqual([err.tiedLabels, err.pickNear, err.pickAsked], [[label], true, asked]);
    assert.strictEqual(step._pick_note, null);
    const slug = { kind: "select", options: [{ label: "A choice", value: label.toLowerCase().replace(/ /g, "_") }] };
    assert.throws(() => _resolveChoiceOption({ value: asked }, {}, slug), /The closest is/, `${asked} by value`);
    assert.strictEqual(matchOptions([asked], opts(label, "Other"), { minScore: ACT_AT_SCORE }), null);
    const watched = { answerPopups: true, slug: "s", tracker: { emit() {} } };
    const ask = (ctx) => askWhichOption(ctx, { loopDepth: 0, forkDepth: 0 }, { type: "select" }, {}, 0, err);
    assert.throws(() => ask(watched), (e) => e.forkPause && e.info.choices[0].label === label);
    assert.doesNotThrow(() => ask({ ...watched, answerPopups: false }));   // nobody watching: no question, the run stops
    assert.strictEqual(run(asked, [label, "Other"], { _pick_answer: label }).option.label, label);
    assert.strictEqual(run(asked, [label, "Other"], { _saved_pick: label }).option.label, label);   // the kept answer, next time
  }
  assert.strictEqual(run("usd to inr", ["USD to INR", "INR to USD"]).option.label, "USD to INR");
  assert.strictEqual(run("Annual Report 2025", ["Annual Report for 2025"]).option, undefined);   // under the bar, as before
  assert.strictEqual(run("Annual Tax Report 2025", ["Annual Tax Report, 2025 Q"]).option.label, "Annual Tax Report, 2025 Q");
});

test("a pick before a step that cannot be undone: a near match is named but never taken", () => {
  const e = run("QR", ["QR Recent", "Annual"], { _strict_pick: true }).err;
  assert.deepStrictEqual(e.tiedLabels, ["QR Recent"]);
  assert.strictEqual(run("QR Recent", ["QR Recent", "Annual"], { _strict_pick: true }).option.label, "QR Recent");
});

test("what was asked, when the list offers it exactly, beats an answer saved earlier", () => {
  const exact = run("QR", ["QR", "QR Recent"], { _saved_pick: "QR Recent" });
  assert.strictEqual(exact.option.label, "QR");
  assert.strictEqual(exact.step._pick_note, null);
  const saved = run("QR", ["QR Recent", "QR Old"], { _saved_pick: "QR Recent" });
  assert.strictEqual(saved.option.label, "QR Recent");
  assert.match(saved.step._pick_note, /as you chose/);
  const gone = run("QR", ["QR Recent", "Annual"], { _saved_pick: "QR Old" });     // saved label no longer offered
  assert.deepStrictEqual(gone.err.tiedLabels, ["QR Recent"]);
  assert.strictEqual(run("QR", ["QR Recent", "Annual"], { _pick_answer: "QR Recent" }).option.label, "QR Recent");   // the person's answer is exact
});

test("a checkbox group picked below the bar fails the group; an exact one still checks its boxes", () => {
  const { matchOptions } = require("../../app/popups/choice");
  const how = { strict: false, minScore: ACT_AT_SCORE };
  assert.strictEqual(matchOptions("annual, Summary", opts("Annual Report", "Summary"), how), null);
  assert.strictEqual(matchOptions("annual report, Summary", opts("Annual Report", "Summary"), how).length, 2);
});

test("only a watched run, outside loops, dry runs and the irreversible step itself, asks, and once", () => {
  const ctx = (extra) => ({ answerPopups: true, slug: "s", tracker: { emit() {} }, ...extra });
  const quiet = { loopDepth: 0, forkDepth: 0 };
  const err = { tiedLabels: ["QR Recent"], pickAsked: "QR", pickNear: true };
  const asks = (c, state, step) => { try { askWhichOption(c, state, step, {}, 3, err); return false; } catch (e) { return e; } };
  const pause = asks(ctx(), quiet, { type: "select", intent: "Pick the report type" });
  assert.ok(pause.forkPause && pause.info.pickNear);
  assert.strictEqual(pause.info.title, "Which one did you mean?");
  assert.match(pause.info.text, /^Step 4 \(Pick the report type\): you asked for "QR"\. The list has no "QR"\. Closest first:/);
  assert.match(pause.info.text, /kept for this workflow/);
  assert.deepStrictEqual(pause.info.choices.map((c) => c.label), ["QR Recent", "None of these, stop the run"]);
  for (const [c, state, step] of [
    [ctx({ answerPopups: false }), quiet, {}], [ctx({ scheduled: true }), quiet, {}], [ctx({ dryRun: true }), quiet, {}],
    [ctx(), { loopDepth: 1, forkDepth: 0 }, {}], [ctx(), { loopDepth: 0, forkDepth: 1 }, {}],
    [ctx(), quiet, { destructive: true }], [ctx(), quiet, { _pick_answer: "QR Recent" }], [ctx(), quiet, { _element_answer: "x" }],
  ]) {
    assert.strictEqual(mayAskPerson(c, state, step), false);
    assert.strictEqual(asks(c, state, { type: "select", ...step }), false);
  }
  assert.strictEqual(mayAskPerson(ctx(), quiet, { _strict_pick: true }), true);     // OD-1: an irreversible step lies ahead
});

test("tiedLabels is closest first", () => {
  assert.deepStrictEqual(tiedLabels("QR", opts("QR Recent", "QR Old")), ["QR Old", "QR Recent"]);
});

// ---- elements whose name changed (B2) and tied look-alikes (B3) ----
const { chromium } = require("playwright");
const { resolveStep } = require("../../app/resolution");
const { executeStep } = require("../../app/handlers");
const { recoverStep } = require("../../app/recovery/cascade");
const { askWhichElement } = require("../../app/run");
const { failureKind } = require("../../app/recovery/failure_response");
const { mapErrorToCode } = require("../../app/tracker");
const mem = require("../../app/popups/pick_memory");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

const button = (name, fp = {}, selector) => ({ type: "click", identity_bundle: {
  signals: [{ engine: "role", selector: selector || `internal:role=button[name="${name}"]`, durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", inner_text: name, ...fp } } });
const page_ = async (html) => {
  const page = await browser.newPage();
  await page.setContent(`${html}<script>window.n=0;document.addEventListener("click",()=>window.n++)</script>`);
  return page;
};
const clicks = (page) => page.evaluate(() => window.n);
const doubtOf = (step, page) => resolveStep(page, step, {}).then(() => null, (e) => e);

test("a single button with a longer name is not the one that was recorded: doubt, nothing clicked", async () => {
  const page = await page_("<button>Save changes</button>");
  const step = button("Save");
  await assert.rejects(() => executeStep(page, step, {}), (e) => e.elementDoubt === true && e.doubt.candidates[0].name === "Save changes");
  assert.strictEqual(await clicks(page), 0);
  assert.strictEqual(step._doubt.recorded, "Save");
  await page.close();
});

// EZ-62: the recorded row left the page (a list drawn on demand); only its stored position still matches, and it holds
// another row. The recording's fingerprint gives no accessible name (a span), so the name comes from its own text.
test("EZ-62: a position-only match holding other words than the recorded row is never clicked", async () => {
  const rows = (...names) => `<h2>Files</h2><ul>${names.map((n) => `<li role=treeitem><span><a href="#">${n}</a></span></li>`).join("")}</ul>`;
  const row = (fp) => ({ type: "click", identity_bundle: { signals: [
    { engine: "text_based", selector: 'internal:text="Target-test.js"', durability: 0.5 },
    { engine: "xpath", selector: "//ul[1]/li[2]/span[1]/a[1]", durability: 0.01 }],
    fingerprint: { tag: "span", role: "", section_heading: "Files", ...fp } } });
  for (const fp of [{ inner_text: "Target-test.js" }, {}]) {
    const page = await page_(rows("alpha.js", "other.yml"));
    const step = row(fp);
    await assert.rejects(() => executeStep(page, step, {}), (e) => e.elementDoubt === true && e.doubt.candidates[0].name === "other.yml");
    assert.strictEqual(await clicks(page), 0);
    assert.strictEqual(step._doubt.recorded, "Target-test.js");
    await page.close();
  }
  const back = await page_(rows("alpha.js", "Target-test.js"));      // the row is on the page again, at its place
  assert.ok(await resolveStep(back, row({ inner_text: "Target-test.js" }), {}));
  await back.close();
});

// Review 2026-12-16: a click in the row of the item searched for (build_follow.py::_follow_searched_row) holds this run's words.
test("a click inside a row that follows an input is not doubted for the recorded item's words", async () => {
  const page = await page_(`<h2>Results</h2><ul>${["Hyperion", "Foundation"].map((n) =>
    `<li class=row><span class=title>${n}</span> paperback</li>`).join("")}</ul>`);
  const step = { type: "click",
    entity_binding: { container_selector: "li.row", identifier: "{{title}}", source: "input", match: "contains", confirmed: true },
    identity_bundle: { signals: [{ engine: "css", selector: "span.title", durability: 0.5 }],
      fingerprint: { tag: "span", role: "", inner_text: "Dune", section_heading: "Results", anchor_phrases: ["paperback"] } } };
  await executeStep(page, step, { title: "Foundation" });
  assert.strictEqual(await clicks(page), 1);
  await page.close();
});

test("LFB-032 shape: 'Pick item 3' is not 'Pick item 27'", async () => {
  const page = await page_("<h2>Endless list</h2><button type=button>Pick item 3</button>");
  const step = button("Pick item 27", { input_type: "button", anchor_phrases: ["Endless list"], section_heading: "Endless list" }, "internal:role=button");
  assert.strictEqual((await doubtOf(step, page)).elementDoubt, true);
  assert.strictEqual(await clicks(page), 0);
  await page.close();
});

test("the person's answer, or one kept from an earlier run, lets that element act; a kept one says so", async () => {
  const page = await page_("<button>Save changes</button>");
  const asked = button("Save");
  asked._element_answer = "Save changes";
  assert.ok(await resolveStep(page, asked, {}));
  const kept = button("Save");
  kept._saved_element = "Save changes";
  assert.ok(await resolveStep(page, kept, {}));
  assert.match(kept._element_note, /"Save" is now "Save changes", as you chose/);
  const other = await page_("<button>Save draft</button>");
  const drift = button("Save");
  drift._saved_element = "Save changes";
  assert.strictEqual((await doubtOf(drift, other)).doubt.candidates[0].name, "Save draft");
  await page.close(); await other.close();
});

test("the recorded name on the page beats a kept answer, with no note", async () => {
  const page = await page_("<button>Save</button><button>Save changes</button>");
  const step = button("Save");
  step._saved_element = "Save changes";
  assert.ok(await resolveStep(page, step, {}));
  assert.strictEqual(step._element_note, undefined);
  await page.close();
});

test("near-misses that are the same name never ask", async () => {
  const cases = [
    ["Buy Now", "buy now"], ["File upload", "File upload Alt+C then U"], ["Pull requests 58 (58)", "Pull requests 61 (61)"],
    ["Show report", "Show report"],
  ];
  for (const [recorded, live] of cases) {
    const page = await page_(`<button>${live}</button>`);
    assert.ok(await resolveStep(page, button(recorded), {}), `${recorded} / ${live}`);
    await page.close();
  }
  const icon = await page_("<button aria-label=''><svg width=10 height=10></svg></button>");
  assert.ok(await resolveStep(icon, button("", {}, "internal:role=button"), {}));      // a nameless icon: nothing to compare
  await icon.close();
});

test("PG-15: a link at its recorded address whose unread count changed is the same link; nothing else is", async () => {
  const link = (extra = {}, sig = {}, fp = {}) => ({ type: "click", identity_bundle: {
    signals: [{ engine: "attr", selector: 'a[href="https://m.test/#inbox"]', durability: 0.96, unique_at_compile: true, ...sig },
      { engine: "xpath", selector: "//a[1]", durability: 0.01, unique_at_compile: true }],
    fingerprint: { role: "link", tag: "a", inner_text: "Inbox", aria_label: "Inbox 6332 unread", section_heading: "", ...fp } }, ...extra });
  const a = (name, text = "Inbox", href = "https://m.test/#inbox") => `<a href="${href}"${name ? ` aria-label="${name}"` : ""}>${text}</a>`;
  const found = async (html, step) => {
    const page = await page_(html);
    const err = await doubtOf(step, page);
    await page.close();
    return !err;
  };
  assert.ok(await found(a("Inbox 6331 unread"), link()));
  assert.ok(await found(a("Inbox 12,045 unread"), link({ _strict_pick: true })));
  assert.ok(await found(a(""), link()), "nothing unread any more");
  assert.ok(await found(a("Inbox 3 unread"), link({}, {}, { aria_label: "" })), "nothing was unread when recorded");
  // Another address, other words, a number the person can see, a step that can't be undone, an address that was shared.
  assert.ok(!await found(a("Inbox 6331 unread", "Inbox", "https://m.test/#other"), link()));
  assert.ok(!await found(a("Inbox 6331 archived"), link()));
  assert.ok(!await found(a("Item 28", "Item 28"), link({}, {}, { inner_text: "Item 27", aria_label: "Item 27" })));
  assert.ok(!await found(a("Inbox 6331 unread"), link({ destructive: true })));
  // A number inside a code is not a count, whether it changed or the code is gone.
  const code = (name) => link({}, {}, { inner_text: "Open", aria_label: name });
  assert.ok(!await found(a("Open AB1002", "Open"), code("Open AB1001")));
  assert.ok(!await found(a("Open INV-1002", "Open"), code("Open INV-1001")));
  assert.ok(!await found(a("", "Open"), code("Open AB1001")));
  // The same address: a number the person can see is still compared; one only a screen reader hears is not, as the link
  // leads to the very place that was recorded.
  assert.ok(!await found(a("", "Invoice 1002"), link({}, {}, { inner_text: "Invoice 1001", aria_label: "" })));
  assert.ok(await found(a("Invoice 1002", "Invoice"), link({}, {}, { inner_text: "Invoice", aria_label: "Invoice 1001" })));
  assert.ok(!await found(a("Inbox 6331 unread"), link({}, { unique_at_compile: false })));
  assert.ok(!await found('<button aria-label="Open item 28">Open</button>', button("Open", { aria_label: "Open item 27" }, "button")));
});

test("a rename heals only once the person has said yes", async () => {
  const html = "<h2>Reports</h2><label>Client name <input></label><button type=button>Show full report</button>";
  const fp = { section_heading: "Reports", label_text: "Client name" };
  const run = async (extra) => {
    const page = await page_(html);
    const step = { ...button("Show report", fp), ...extra };
    const result = await recoverStep(page, step, {}, "s", 0, "", { emit() {} }, Object.assign(new Error("miss"), { resolveMiss: true }));
    const n = await clicks(page);
    await page.close();
    return { result, n, step };
  };
  const first = await run({});
  assert.strictEqual(first.result, false);
  assert.strictEqual(first.n, 0);
  assert.strictEqual(first.step._doubt.candidates[0].name, "Show full report");
  const answered = await run({ _element_answer: "Show full report" });
  assert.deepStrictEqual(answered.result, { tier: "L2", method: "landmark" });
  assert.strictEqual(answered.n, 1);
});

test("two look-alikes with different names: doubt names both; the answer takes exactly one", async () => {
  const html = "<h2>List</h2><button>Report 2025</button><button>Report 2026</button>";
  const page = await page_(html);
  const step = button("Report", { section_heading: "List" }, "internal:role=button");
  const err = await doubtOf(step, page);
  assert.ok(err.ambiguous);
  assert.deepStrictEqual(step._doubt.candidates.map((c) => c.name).sort(), ["Report 2025", "Report 2026"]);
  const chosen = { ...step, _element_answer: "Report 2026" };
  const loc = await resolveStep(page, chosen, {});
  assert.strictEqual(await loc.innerText(), "Report 2026");
  const neither = { ...step, _element_answer: "Report 2027" };
  assert.ok((await doubtOf(neither, page)).ambiguous);
  await page.close();
});

// MD-33: a Google Forms option is a <label> with no role, so its fingerprint gives no accessible name; its words are its
// own text. A renamed option tied with its neighbours on the class signal: the tie is still a question, never a pick.
test("MD-33: tied look-alikes of a nameless label are named by the recorded text, so a watched run can ask", async () => {
  const page = await page_(`<h2>Will you attend?</h2>${["Yes, absolutely", "Not sure", "No"].map((n) => `<label class=opt><span>${n}</span></label>`).join("")}`);
  const step = { type: "click", identity_bundle: { signals: [
    { engine: "css", selector: "label.opt", durability: 0.5 },
    { engine: "xpath", selector: "//label[1]", durability: 0.01 }],
    fingerprint: { tag: "label", role: "", inner_text: "Yes, definitely", section_heading: "Will you attend?" } } };
  const err = await doubtOf(step, page);
  assert.ok(err.ambiguous, String(err && err.message));
  assert.strictEqual(step._doubt.recorded, "Yes, definitely");
  assert.deepStrictEqual(step._doubt.candidates.map((c) => c.name).sort(), ["No", "Not sure", "Yes, absolutely"]);
  assert.strictEqual(await clicks(page), 0);
  await page.close();
});

test("a tied row that follows an input names no recorded words, so nothing is asked or kept", async () => {
  const page = await page_(`<h2>Will you attend?</h2>${["Yes, absolutely", "Not sure", "No"].map((n) => `<label class=opt><span>${n}</span></label>`).join("")}`);
  const step = { type: "click", entity_binding: { identifier: "{{answer}}", match: "contains", confirmed: true }, identity_bundle: { signals: [
    { engine: "css", selector: "label.opt", durability: 0.5 },
    { engine: "xpath", selector: "//label[1]", durability: 0.01 }],
    fingerprint: { tag: "label", role: "", inner_text: "Yes, definitely", section_heading: "Will you attend?" } } };
  const err = await doubtOf(step, page);
  assert.ok(err.ambiguous, String(err && err.message));
  assert.strictEqual(step._doubt, undefined);
  // "Always the same one" was the answer: the row does not follow the input, so the recorded words count again.
  const always = { ...step, entity_binding: { ...step.entity_binding, confirmed: false } };
  assert.ok((await doubtOf(always, page)).ambiguous);
  assert.strictEqual(always._doubt.recorded, "Yes, definitely");
  assert.strictEqual(await clicks(page), 0);
  await page.close();
});

test("twins with the same name are not a question", async () => {
  const page = await page_("<h2>List</h2><button>Edit</button><button>Edit</button>");
  const step = button("Edit", { section_heading: "List" }, "internal:role=button");
  const err = await doubtOf(step, page);
  assert.ok(err.ambiguous);
  assert.strictEqual(step._doubt, undefined);
  await page.close();
});

test("askWhichElement: the same guards as an option; distinct names only", () => {
  const ctx = (extra) => ({ answerPopups: true, slug: "s", tracker: { emit() {} }, ...extra });
  const quiet = { loopDepth: 0, forkDepth: 0 };
  const doubt = { recorded: "Save", candidates: [{ name: "Save changes", score: 0.7 }, { name: "Save draft", score: 0.6 }] };
  const asks = (c, state, step, d = doubt) => { try { askWhichElement(c, state, { type: "click", intent: "Save the client", ...step }, {}, 5, d); return false; } catch (e) { return e; } };
  const pause = asks(ctx(), quiet, {});
  assert.ok(pause.forkPause && pause.info.element && pause.info.pickTie);
  assert.strictEqual(pause.info.title, "Is this the right one?");
  assert.match(pause.info.text, /^Step 6 \(Save the client\): 2 items match "Save"\. Which one did you mean\?/);
  assert.deepStrictEqual(pause.info.choices.map((c) => c.label), ["Save changes", "Save draft", "None of these, stop the run"]);
  assert.strictEqual(pause.info.asked, "Save");
  for (const [c, state, step] of [[ctx({ answerPopups: false }), quiet, {}], [ctx({ scheduled: true }), quiet, {}], [ctx({ dryRun: true }), quiet, {}],
    [ctx(), { loopDepth: 1, forkDepth: 0 }, {}], [ctx(), { loopDepth: 0, forkDepth: 1 }, {}], [ctx(), quiet, { destructive: true }],
    [ctx(), quiet, { _element_answer: "Save draft" }]]) assert.strictEqual(asks(c, state, step), false);
  assert.strictEqual(asks(ctx(), quiet, {}, { recorded: "Save", candidates: [{ name: "Edit", score: 1 }, { name: "edit", score: 1 }] }), false);
});

test("the failure is named element_changed everywhere, and the run's own sentence is the cause", () => {
  const err = Object.assign(new Error("Step 6 uses \"Save\". The page now shows \"Save changes\" instead, so nothing was clicked."), { elementDoubt: true });
  assert.strictEqual(failureKind(err), "element_changed");
  assert.strictEqual(mapErrorToCode(err), "element_changed");
  assert.strictEqual(require("../../app/errors").plainCause(err).summary, err.message);
});

test("an element answer is kept apart from an option answer of the same step and words", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-picks-"));
  mem.remember(dir, "w", "s", "step_a", "Save", "Save As");
  mem.remember(dir, "w", "s", "step_a@element", "Save", "Save changes");
  const kept = mem.load(dir, "w", "s");
  assert.strictEqual(mem.recall(kept, "step_a", "Save"), "Save As");
  assert.strictEqual(mem.recall(kept, "step_a@element", "Save"), "Save changes");
});

test("LFB-036: a near pick records the option picked, so the read-back checks it; a refused pick records nothing", () => {
  const slip = run("Maharastra", ["Maharashtra", "Karnataka"]);
  assert.strictEqual(slip.step._picked_label, "Maharashtra");
  const refused = run("Recieved", ["Received", "Rejected"]);
  assert.ok(refused.err.badInput && refused.err.pickNear);
  assert.strictEqual(refused.step._picked_label, undefined);
});

test("LFB-037: a stop sentence never shows an input name that is not there", () => {
  const e = run("Item 27", ["Item 2", "Item 3", "Item 20"], { input_binding: undefined }).err;
  assert.match(e.message, /^"Item 27" is not one of: /);
  assert.doesNotMatch(e.message, /undefined|Input "/);
});

test("LFB-038: the stop sentence for a tie names every candidate; one candidate reads as before", () => {
  const { elementChangedMessage } = require("../../app/run");
  const two = elementChangedMessage(1, { recorded: "Save", candidates: [{ name: "Save draft" }, { name: "Save final" }] });
  assert.match(two, /^Step 2 uses "Save"\. The page now shows "Save draft" and "Save final" instead, so nothing was clicked\. /);
  assert.match(elementChangedMessage(1, { recorded: "Save", candidates: [{ name: "Save draft" }] }), /shows "Save draft" instead/);
});

test("LFB-039/038: twins at the recorded place are not picked by place; two names reach the question with both", async () => {
  const withXpath = (name) => ({ type: "click", identity_bundle: { signals: [
    { engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.95 },
    { engine: "xpath", selector: "xpath=/html/body/div[1]/button[1]", durability: 0.01 },
  ], fingerprint: { role: "button", tag: "button", inner_text: name } } });
  const twins = await page_("<div><button>Save</button><button>Save</button></div>");
  const step = withXpath("Save");
  const err = await doubtOf(step, twins);
  assert.ok(err.ambiguous);
  assert.strictEqual(step._doubt, undefined);
  assert.strictEqual(await clicks(twins), 0);
  await twins.close();
  const names = await page_("<div><button>Save draft</button><button>Save final</button></div>");
  const step2 = { ...withXpath("Save"), identity_bundle: { signals: [
    { engine: "role", selector: "internal:role=button", durability: 0.95 },
    { engine: "xpath", selector: "xpath=/html/body/div[1]/button[1]", durability: 0.01 }], fingerprint: { role: "button", tag: "button", inner_text: "Save" } } };
  const err2 = await doubtOf(step2, names);
  assert.ok(err2.ambiguous);
  assert.deepStrictEqual(step2._doubt.candidates.map((c) => c.name).sort(), ["Save draft", "Save final"]);
  await names.close();
});

// MD-48: words that differ only by a symbol the normaliser drops are different choices when the person wrote the symbol.
test("a typed value never picks a recorded choice with another symbol, also before a step that cannot be undone", () => {
  for (const [asked, label] of [["Rh -", "Rh +"], ["Rh +", "Rh -"], ["Hotel ★★", "Hotel ★★★"], ["Grade A*", "Grade A"], ["Rh (-)", "Rh"]]) {
    for (const extra of [{}, { _strict_pick: true }]) {
      const got = run(asked, [label, "Other"], extra);
      assert.ok(got.err && got.err.badInput, `${asked} took ${label}`);
      assert.deepStrictEqual(got.err.tiedLabels, [label]); // named, so a watched run asks
      assert.strictEqual(got.step._pick_note, null);
    }
    const slug = { control_kind: "choice", kind: "select", options: [{ label, value: label.toLowerCase().replace(/\W+/g, "_").replace(/_$/, "") }] };
    assert.throws(() => _resolveChoiceOption({ value: asked }, {}, slug), /The closest is/, `${asked} by value`);
    const { matchOptions } = require("../../app/popups/choice");
    assert.strictEqual(matchOptions([asked], opts(label, "Other"), { minScore: ACT_AT_SCORE }), null);
  }
  assert.strictEqual(run("Rh -", ["Rh +", "RH -"], { _strict_pick: true }).option.label, "RH -");
});

test("punctuation, decoration and signs that are part of a value still pick", () => {
  for (const [asked, label] of [["Closed - Won", "Closed Won"], ["Closed Won", "Closed – Won"], ["Next", "Next →"], ["India", "🇮🇳 India"],
    ["Office", "Office ®"], ["Rh −", "Rh -"], ["a+", "A+"], ["-500", "−500"], ["$100", "$ 100"], ["50% - 60%", "50% 60%"]]) {
    assert.strictEqual((run(asked, [label, "Other"], { _strict_pick: true }).option || {}).label, label, asked);
  }
  assert.strictEqual(matchOption("-500", opts("Rs. -500", "Other")).label, "Rs. -500");
  const long = `${"word ".repeat(23)}abcde`;   // 120 characters
  assert.strictEqual(run(`${long} ★`, [long, "Other"], { _strict_pick: true }).option.label, long);   // the recording cut the words
});

test("an answer kept for one symbol is not used for another", () => {
  const memory = require("../../app/popups/pick_memory");
  const kept = { [memory.keyOf("s", "Rh -")]: "Rh negative" };
  assert.strictEqual(memory.recall(kept, "s", "Rh -"), "Rh negative");
  assert.strictEqual(memory.recall(kept, "s", "rh −"), "Rh negative");
  assert.strictEqual(memory.recall(kept, "s", "Rh +"), null);
});
