"use strict";
// MD-44 / EZ-98: a repair stage never acts on an element the scored look did not accept. The step is MR2c's own: its
// main address is general, and once the label is renamed it matches one other link.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-identity-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "600";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";

const { chromium } = require("playwright");
const { recoverStep, createActionGuard } = require("../../app/recovery/cascade");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

const page_ = async (html) => {
  const page = await browser.newPage();
  await page.setContent(`${html}<script>window.hit=[];document.addEventListener("click",(e)=>{const t=e.target.closest("[data-is]");window.hit.push(t?t.dataset.is:"other");e.preventDefault()})</script>`);
  return page;
};
const hits = (page) => page.evaluate(() => window.hit);
const MISS = { resolveMiss: true };
const recover = (page, step, flags = MISS, guard = null) =>
  recoverStep(page, step, {}, "s", 0, step.selector, { emit() {} }, Object.assign(new Error("failed"), flags), null, null, guard);

const GENERAL = '[role="link"][data-component="Link"]';
const label = (extra = {}) => ({ type: "click", selector: GENERAL, identity_bundle: { signals: [
  { engine: "attr", selector: GENERAL, durability: 0.96 },
  { engine: "role", selector: 'internal:role=link[name="QA-MD-good first issue"]', durability: 0.35 },
  { engine: "text_based", selector: 'internal:text="QA-MD-good first issue"', durability: 0.35 },
  { engine: "css-structural", selector: "a.labelLink", durability: 0.3 }],
  fingerprint: { role: "link", tag: "a", inner_text: "QA-MD-good first issue", section_heading: "Comments",
    anchor_phrases: ["Global navigation menu"] } }, ...extra });
const issue = (name) => `<h1>Issue</h1><a href="#o" role=link data-component=Link data-is=owner>demo-owner</a>
  <h2>Comments</h2><p><a href="#l" class=labelLink data-is=label>${name}</a></p>`;

for (const type of ["click", "dblclick", "right_click", "repeat_click", "hover", "focus"]) {
  test(`MD-44: ${type}: a renamed label is never replaced by the one link its general address matches`, async () => {
    const page = await page_(issue("QA-MD-good-first-issue"));
    const step = label({ type });
    assert.strictEqual(await recover(page, step), false);
    assert.deepStrictEqual(await hits(page), []);
    assert.strictEqual(step._doubt.candidates[0].name, "QA-MD-good-first-issue"); // a watched run asks about it
    await page.close();
  });
}

test("MD-44: on a page with more links than the search reads, the renamed label is still asked about, then taken", async () => {
  const many = Array.from({ length: 60 }, (_, n) => `<a href="#n" data-is=nav>Menu ${n}</a>`).join(" ");
  const page = await page_(many + issue("QA-MD-good-first-issue"));
  const step = label();
  assert.strictEqual(await recover(page, step), false);
  assert.deepStrictEqual(await hits(page), []);
  assert.deepStrictEqual(step._doubt.candidates.map((c) => c.name), ["QA-MD-good-first-issue"]);
  assert.ok(await recover(page, label({ _element_answer: "QA-MD-good-first-issue" })));
  assert.deepStrictEqual(await hits(page), ["label"]);
  await page.close();
});

test("MD-44: a value is never typed into, chosen in or read from an element the scored look refused", async () => {
  const cases = [
    ["fill", "input", { value: "x" }, "<label>Coupon <input class=f></label>", "Amount", "textbox"],
    ["select", "select", { value: "b" }, "<label>Country <select class=f><option>a<option>b</select></label>", "Amount", "combobox"],
    ["extract", "span", { extract: { name: "v" } }, "<span class=f>Refund policy</span>", "Total due", ""],
  ];
  for (const [type, tag, rest, html, name, role] of cases) {
    const page = await page_(html);
    const step = { type, selector: ".f", ...rest, identity_bundle: { signals: [{ engine: "css", selector: ".f", durability: 0.9 }],
      fingerprint: { role, tag, inner_text: tag === "span" ? name : "", label_text: tag === "span" ? "" : name, aria_label: tag === "span" ? "" : name } } };
    assert.strictEqual(await recover(page, step), false, type);
    assert.notStrictEqual(await page.locator(".f").evaluate((e) => e.value || ""), rest.value, type);
    await page.close();
  }
});

test("EZ-98: a step that cannot be undone is not pressed on a text match the scored look refused", async () => {
  const page = await page_("<a href='#' data-is=wrong>How to Delete account data safely</a>");
  const step = { type: "click", destructive: true, selector: 'text="Delete account"', identity_bundle: {
    signals: [{ engine: "text_based", selector: 'internal:text="Delete account"', durability: 0.8 }],
    fingerprint: { role: "button", tag: "button", inner_text: "Delete account" } } };
  assert.strictEqual(await recover(page, step), false);
  assert.deepStrictEqual(await hits(page), []);
  await page.close();
});

test("a first-layer retry keeps the scored look too", async () => {
  const page = await page_(issue("QA-MD-good-first-issue"));
  assert.strictEqual(await recover(page, label(), { message: "element is not enabled" }), false);
  assert.deepStrictEqual(await hits(page), []);
  await page.close();
});

test("the recorded element still heals: it came late, its class changed, it moved", async () => {
  for (const destructive of [false, true]) {
    const page = await page_("<h1>Issue</h1><div id=at></div>");
    await page.evaluate(() => setTimeout(() => {
      document.getElementById("at").innerHTML = "<h2>Comments</h2><p><a href='#l' class=renamed data-is=label>QA-MD-good first issue</a></p>";
    }, 500));
    const result = await recover(page, label({ destructive }));
    assert.ok(result, `destructive ${destructive}`);
    assert.deepStrictEqual(await hits(page), ["label"]);
    await page.close();
  }
});

const SAVE = (extra) => ({ type: "click", selector: "button.go", identity_bundle: { signals: [
  { engine: "css", selector: "button.go", durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", inner_text: "Save" } }, ...extra });
const dialog = (name) => `<div role=dialog style="position:fixed;inset:0;background:#fff"><button class=go data-is=dialog>${name}</button></div>`;

test("dialog retry: takes the recorded button in the open dialog out of two twins, never a different one", async () => {
  const twins = await page_(`<button class=go data-is=page>Save</button>${dialog("Save")}`);
  assert.deepStrictEqual(await recover(twins, SAVE(), { ambiguous: true }), { tier: "L2", method: "dialog" });
  assert.deepStrictEqual(await hits(twins), ["dialog"]);
  await twins.close();
  const other = await page_(`<button class=go data-is=page>Save</button><button class=go data-is=page>Save</button>${dialog("Discard")}`);
  assert.strictEqual(await recover(other, SAVE(), { ambiguous: true }), false);
  assert.deepStrictEqual(await hits(other), []);
  await other.close();
});

test("dialog retry: a covered button that was found is not swapped for its twin in the dialog", async () => {
  const page = await page_(`<h2>Files</h2><button class=go data-is=page>Delete</button><div role=dialog style="position:fixed;inset:0;background:#fff">
    <h2>Folder</h2><button class=go data-is=dialog>Delete</button></div>`);
  const step = SAVE({ destructive: true });
  step.identity_bundle.fingerprint = { role: "button", tag: "button", inner_text: "Delete", section_heading: "Files" };
  assert.strictEqual(await recover(page, step, { clickNotReceived: true }), false);
  assert.ok(!(await hits(page)).includes("dialog"));
  await page.close();
});

test("a step that cannot be undone and may have acted is not pressed again", async () => {
  const page = await page_("<button class=go data-is=page>Save</button>");
  const step = SAVE({ destructive: true, validation: { assertions: [{ type: "selector_present", target: ".sent", required: true, timeout_ms: 20 }] } });
  const guard = createActionGuard(step, { acted: true });
  assert.strictEqual(await recover(page, step, { verifyFail: true }, guard), false);
  assert.deepStrictEqual(await hits(page), []);
  assert.strictEqual(guard.blocked, "action-may-have-taken-effect");
  await page.close();
});

test("MD-44: a whole run nobody watches stops at the renamed label with nothing pressed, never finished", async () => {
  const { runPlan } = require("../../app/run");
  const page = await page_(issue("QA-MD-good-first-issue"));
  await assert.rejects(() => runPlan(page, [label()], {}, 0, "md44", { tracker: { emit() {} } }),
    (e) => e.elementDoubt === true && /QA-MD-good-first-issue/.test(e.message));
  assert.deepStrictEqual(await hits(page), []);
  await page.close();
});

// The recorded words are over 80 characters (no accessible name is made of them) and live only in the step's own signals and
// text, which the landmark and dialog searches replace: another element must still be told apart by them.
const LONG = "Quarterly settlement report for the northern region covering all clients and accounts reviewed in March";
const words = (n, name, extra) => ({ type: "click", selector: `${n}.rec`, identity_bundle: { signals: [
  { engine: "css-structural", selector: `${n}.rec`, durability: 0.3 },
  { engine: "text_based", selector: `internal:text="${name}"`, durability: 0.35 }],
  fingerprint: { role: n === "a" ? "link" : "button", tag: n, inner_text: name, section_heading: "Reports" } }, ...extra });
const menu = (n) => Array.from({ length: n }, (_, i) => `<a href="#n" data-is=nav>Menu ${i}</a>`).join(" ");

for (const [size, n] of [["small", 5], ["big", 60]]) {
  test(`review: a long-named link is not swapped for another one in its section (${size} page), and the answer is used`, async () => {
    const other = "Open client accounts for the northern region and every settlement report that was reviewed by the team in April";
    const page = await page_(`${menu(n)}<h2>Reports</h2><p><a href="#o" data-is=other>${other}</a></p>`);
    const step = words("a", LONG);
    assert.strictEqual(await recover(page, step), false);
    assert.deepStrictEqual(await hits(page), []);
    assert.strictEqual(step._doubt.recorded, LONG);
    const answer = step._doubt.candidates[0].name;
    assert.ok(await recover(page, words("a", LONG, { _element_answer: answer })), "the person's answer is taken");
    assert.deepStrictEqual(await hits(page), ["other"]);
    await page.close();
  });

  test(`review: the long text alone, with no signal that holds it, tells them apart (${size} page)`, async () => {
    const page = await page_(`${menu(n)}<h2>Reports</h2><p><a href="#o" data-is=other>Open client accounts</a></p>`);
    const step = words("a", LONG);
    step.identity_bundle.signals.pop();
    step.selector = "a.gone";
    assert.strictEqual(await recover(page, step), false);
    assert.deepStrictEqual(await hits(page), []);
    await page.close();
  });
}

test("review: the dialog retry never presses a differently worded button for a long-named one", async () => {
  const html = (name) => `<h2>Reports</h2><button class=rec data-is=page>One</button><button class=rec data-is=page>Two</button>
    <div role=dialog style="position:fixed;inset:0;background:#fff"><h2>Reports</h2><button class=rec data-is=dialog>${name}</button></div>`;
  for (const destructive of [false, true]) {
    for (const signal of [true, false]) {
      const page = await page_(html("Discard"));
      const step = words("button", LONG, { destructive });
      if (!signal) step.identity_bundle.signals.pop();
      assert.strictEqual(await recover(page, step, { ambiguous: true }), false, `destructive ${destructive}, signal ${signal}`);
      assert.deepStrictEqual(await hits(page), []);
      await page.close();
    }
  }
  // Its own words in the dialog, longer than the page reader keeps, are still the same words.
  const longer = `${LONG} and in the following quarter as well`;
  const { recoverWithDialogScope } = require("../../app/recovery/cascade");
  const same = await page_(html(longer));
  assert.strictEqual(await recoverWithDialogScope(same, words("button", longer), {}, "s", 0, "button.rec", { emit() {} }), true);
  assert.deepStrictEqual(await hits(same), ["dialog"]);
  await same.close();
});

test("review: a plain element's short words, kept only in its signals, still tell it apart in a dialog", async () => {
  const page = await page_(`<div role=dialog><h2>Confirm</h2><span class=rec data-is=dialog>Discard</span></div>`);
  const step = { type: "click", selector: "span.rec", identity_bundle: { signals: [
    { engine: "css", selector: "span.rec", durability: 0.3 }, { engine: "text_based", selector: 'internal:text="Keep it"', durability: 0.35 }],
    fingerprint: { role: "", tag: "span", section_heading: "Confirm" } } };
  const { recoverWithDialogScope } = require("../../app/recovery/cascade");
  assert.strictEqual(await recoverWithDialogScope(page, step, {}, "s", 0, "span.rec", { emit() {} }), false);
  assert.deepStrictEqual(await hits(page), []);
  await page.close();
});

// The normal case for a new recording: no signal is made of words over 80 characters, so only the fingerprint holds them.
test("a step that cannot be undone compares the long recorded words on its first try too", async () => {
  const { runPlan } = require("../../app/run");
  const run = async (live, recorded, extra) => {
    const page = await page_(`<h2>Reports</h2><button class=rec data-is=it>${live}</button>`);
    const step = words("button", recorded, extra);
    step.identity_bundle.signals.pop();
    const error = await runPlan(page, [step], {}, 0, "long", { tracker: { emit() {} } }).then(() => null, (e) => e);
    const pressed = await hits(page);
    await page.close();
    return { error, pressed };
  };
  const wrong = await run("Discard everything", LONG, { destructive: true });
  assert.strictEqual(wrong.error && wrong.error.elementDoubt, true);
  assert.deepStrictEqual(wrong.pressed, []);
  // The recorded element, unchanged: also when its words end in a key hint, or are longer than the page reader keeps.
  const cut = `${LONG} and in the following quarter as well`;
  for (const [live, recorded] of [[LONG, LONG], [`${LONG} Ctrl+Enter`, `${LONG} Ctrl+Enter`], [cut, cut.slice(0, 120).trim()]]) {
    assert.deepStrictEqual((await run(live, recorded, { destructive: true })).pressed, ["it"], recorded);
  }
});

// EZ-101 (owner, 2026-12-24): an ordinary step compares long recorded words on its first try too.
const OTHER = "Open client accounts for the northern region and every settlement report that was reviewed by the team in April";
const firstTry = async (live, recorded, { extra = {}, inputs = {}, ctx = {} } = {}) => {
  const { runPlan } = require("../../app/run");
  const page = await page_(`<h2>Reports</h2><button class=rec data-is=it>${live}</button>`);
  const step = words("button", recorded, extra);
  step.identity_bundle.signals.pop();
  const error = await runPlan(page, [step], { ...inputs }, 0, "long", { tracker: { emit() {} }, ...ctx }).then(() => null, (e) => e);
  const pressed = await hits(page);
  await page.close();
  return { error, pressed };
};

for (const type of ["click", "dblclick", "right_click", "repeat_click", "focus"]) {
  test(`EZ-101: ${type}: another element in the recorded place is not pressed; the recorded one is`, async () => {
    for (const live of ["Discard everything", OTHER]) {
      const wrong = await firstTry(live, LONG, { extra: { type } });
      assert.strictEqual(wrong.error && wrong.error.elementDoubt, true, live);
      assert.deepStrictEqual(wrong.pressed, []);
    }
    const right = await firstTry(LONG, LONG, { extra: { type } });
    assert.ok(!right.error, String(right.error));
    if (type !== "right_click") assert.ok(right.pressed.length); // a right click sends no "click" event
  });
}

test("EZ-101: a watched run asks and uses the answer; a scheduled run and a loop stop", async () => {
  const watched = await firstTry(OTHER, LONG, { ctx: { answerPopups: true } });
  assert.strictEqual(watched.error.forkPause, true);
  assert.deepStrictEqual(watched.pressed, []);
  assert.ok(JSON.stringify(watched.error.info).includes("None of these"));
  assert.ok(JSON.stringify(watched.error.info).includes(OTHER));
  const pickMemory = require("../../app/popups/pick_memory");
  const kept = await firstTry(OTHER, LONG, { ctx: { scheduled: true, savedPicks: { [pickMemory.keyOf("0@element", LONG)]: OTHER } } });
  assert.deepStrictEqual(kept.pressed, ["it"]);
  const scheduled = await firstTry(OTHER, LONG, { ctx: { answerPopups: true, scheduled: true } });
  assert.strictEqual(scheduled.error.forkPause, undefined);
  assert.strictEqual(scheduled.error.elementDoubt, true);
  const { runPlan } = require("../../app/run");
  const page = await page_(`<h2>Reports</h2><button class=rec data-is=it>${OTHER}</button>`);
  const step = words("button", LONG);
  step.identity_bundle.signals.pop();
  const loop = { type: "for_each", items: "rows", as: "row", max_iterations: 2, steps: [step] };
  const looped = await runPlan(page, [loop], { rows: "a" }, 0, "long", { tracker: { emit() {} }, answerPopups: true }).then(() => null, (e) => e);
  assert.strictEqual(looped && !looped.forkPause && /Quarterly settlement/.test(looped.message), true, String(looped));
  assert.deepStrictEqual(await hits(page), []);
  await page.close();
});

test("EZ-101: the recorded element is not refused for a run input, a run date or the 120-character cut", async () => {
  const text = (who) => `Open the quarterly settlement report for ${who} covering all of the accounts that were reviewed in March and approved by the regional office`;
  const cut = (t) => t.slice(0, 120).trim();
  const recorded = cut(text("{{client}}").replace("{{client}}", "Northern Traders Limited")).replace("Northern Traders Limited", "{{client}}");
  for (const client of ["Acme", "Northern Traders Limited", "The Very Long Named Company of Eastern Provinces"]) {
    assert.deepStrictEqual((await firstTry(text(client), recorded, { inputs: { client } })).pressed, ["it"], client);
    // Another client's report in the same place is still another element.
    const wrong = await firstTry(text("Globex"), recorded, { inputs: { client } });
    assert.deepStrictEqual(wrong.pressed, [], client);
  }
  const dated = (d) => `Show the settlement report as it stood on ${d} for every one of the accounts in the northern region, reviewed by the office`;
  assert.deepStrictEqual((await firstTry(dated("September 14, 2027"), cut(dated("May 4, 2026")), { inputs: { day: "2027-09-14" } })).pressed, ["it"]);
  assert.deepStrictEqual((await firstTry(dated("September 15, 2027"), cut(dated("May 4, 2026")), { inputs: { day: "2027-09-14" } })).pressed, []);
  // Words added after a whole recorded text are another name for a step that cannot be undone.
  const more = `Send the report for {{client}} to every one of the accounts in the northern region today`;
  const wrong = await firstTry(`${more.replace("{{client}}", "Acme")} and then remove all of the accounts it was sent to from the list`, more, { inputs: { client: "Acme" }, extra: { destructive: true } });
  assert.deepStrictEqual(wrong.pressed, []);
});

test("EZ-101: a row that would follow an input is compared by name when the person said always the same one", async () => {
  const row = { container_selector: "body", identifier: "{{q}}", match: "contains" };
  const live = `${OTHER} for Acme`;
  const run = (confirmed) => firstTry(live, LONG, { extra: { entity_binding: { ...row, confirmed } }, inputs: { q: "Acme" } });
  const always = await run(false);
  assert.strictEqual(always.error && always.error.elementDoubt, true);
  assert.deepStrictEqual(always.pressed, []);
  assert.deepStrictEqual((await run(true)).pressed, ["it"]); // in force: the row holds this run's words
});

test("EZ-101: a step that reads or types is not compared by long words", async () => {
  const { runPlan } = require("../../app/run");
  const run = async (extra) => {
    const page = await page_(`<h2>Reports</h2><div class=rec id=box contenteditable>${OTHER}</div>`);
    const step = { selector: "#box", identity_bundle: { signals: [{ engine: "css", selector: "#box", durability: 0.6 }],
      fingerprint: { tag: "div", inner_text: LONG, element_id: "box", css_class_tokens: ["rec"], section_heading: "Reports" } }, ...extra };
    const inputs = {};
    const error = await runPlan(page, [step], inputs, 0, "long", { tracker: { emit() {} } }).then(() => null, (e) => e);
    const shown = await page.locator("#box").innerText();
    await page.close();
    assert.ok(!error, String(error));
    return { inputs, shown };
  };
  assert.strictEqual((await run({ type: "extract", output_name: "report", extract: { source: "text" } })).inputs.report, OTHER);
  assert.strictEqual((await run({ type: "type", value: "hello" })).shown, "hello");
});

test("an answer kept for a long-named element is used by the next run", async () => {
  const { runPlan } = require("../../app/run");
  const pickMemory = require("../../app/popups/pick_memory");
  const step = () => {
    const s = words("a", LONG);
    s.identity_bundle.signals.pop();
    s.selector = s.identity_bundle.signals[0].selector = "a.gone";
    return s;
  };
  const page = await page_(`<h2>Reports</h2><p><a href="#o" data-is=other>Open client accounts</a></p>`);
  const run = (savedPicks) => runPlan(page, [step()], {}, 0, "kept", { tracker: { emit() {} }, savedPicks });
  const asked = await run({}).then(() => null, (e) => e);
  assert.strictEqual(asked.doubt.recorded, LONG);
  assert.deepStrictEqual(await hits(page), []);
  await run({ [pickMemory.keyOf("0@element", asked.doubt.recorded)]: asked.doubt.candidates[0].name });
  assert.deepStrictEqual(await hits(page), ["other"]);
  await page.close();
});
