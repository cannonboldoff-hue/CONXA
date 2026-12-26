"use strict";
// Rule 4 (owner, 2026-12-26): what a watching person does during a hand-over is recorded with the recorder's own page
// script, they say how often it applies, and later runs do the same. Nothing is pressed that nobody asked for, or twice.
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
const assert = require("node:assert");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");
const learned = require("../../app/learned_steps");
const { signatureOf } = require("../../app/popup_memory");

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
  if (person) await person(page);
  await running;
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
  const probe = await page.evaluate(require("../../app/page_scripts").dialogProbe);
  await page.close();
  return signatureOf(probe);
};

test("what the person did is kept with how often, only after a second yes when it may not be undone", async () => {
  const { error, log, kept } = await run(PAGE(popup("Fee due 200")), [click("Send")], { person: pay("Every time", "Yes") });
  assert.ifError(error);
  assert.deepStrictEqual(log, ["popup:Pay fee", "send"]);
  assert.strictEqual(kept.length, 1);
  assert.strictEqual(kept[0].often, "always");
  assert.strictEqual(kept[0].step_key, "Send");
  assert.strictEqual(kept[0].sent, true);
  assert.deepStrictEqual(kept[0].events.filter((e) => e.payload.action).map((e) => e.payload.action.action), ["click"]);
});

test("Just once, and a no to the second question, keep nothing", async () => {
  for (const person of [pay("Just once"), pay("Sometimes", "No")]) {
    const { error, log, kept } = await run(PAGE(popup("Fee due 200")), [click("Send")], { person });
    assert.ifError(error);
    assert.deepStrictEqual(log, ["popup:Pay fee", "send"]);
    assert.deepStrictEqual(kept, []);
  }
});

test("a password, a code, and what the page's own script pressed are never kept", async () => {
  const typed = (label, type, value) => [popup("Confirm it is you", undefined, `<label>${label}<input type="${type}"></label>`), async (page) => {
    await page.locator("#__conxa_handover_banner__").waitFor();
    await page.getByLabel(label).fill("");
    await page.getByLabel(label).pressSequentially(value);
    await press(page, "Pay fee");
    await bar(page, "Done");
  }];
  for (const [html, person] of [typed("Password", "password", "hunter22"), typed("Code", "text", "482913")]) {
    const { error, kept } = await run(PAGE(html), [click("Send")], { person });
    assert.ifError(error);
    assert.deepStrictEqual(kept, []);
  }
  const boxes = await run(PAGE(popup("Enter the code", undefined, [1, 2, 3, 4, 5, 6].map((n) => `<input aria-label="Digit ${n}">`).join(""))), [click("Send")], { person: async (page) => {
    await page.locator("#__conxa_handover_banner__").waitFor();
    for (const n of [1, 2, 3, 4, 5, 6]) await page.getByLabel(`Digit ${n}`).pressSequentially(String(n));
    await press(page, "Pay fee");
    await bar(page, "Done");
  } });
  assert.ifError(boxes.error);
  assert.deepStrictEqual(boxes.kept, []);
  const byScript = await run(PAGE(popup("Fee due 200")), [click("Send")], { person: async (page) => {
    await page.locator("#__conxa_handover_banner__").waitFor();
    await page.evaluate(() => document.querySelector("[data-x]").click());
    await bar(page, "Done");
  } });
  assert.ifError(byScript.error);
  assert.deepStrictEqual(byScript.kept, []);
});

test("the same popup, word for word, is dealt with the same way with nobody watching, and once", async () => {
  const html = popup("Fee due 200");
  const have = [{ id: "a", often: "sometimes", step_key: "Send", signature: await sigOf(html), steps: [click("Pay fee", { destructive: true })] }];
  const same = await run(PAGE(html), [click("Send"), click("Next")], { watched: false, have });
  assert.ifError(same.error);
  assert.deepStrictEqual(same.log, ["popup:Pay fee", "send", "next"]);
  // Another amount is another popup: named, nothing pressed.
  const other = await run(PAGE(popup("Fee due 900")), [click("Send")], { watched: false, have });
  assert.deepStrictEqual(other.log, []);
  assert.match(other.error.message, /Fee due 900/);
  // It comes back after it was paid: never paid a second time.
  const again = await run(PAGE(html, `document.addEventListener("click", (e) => { if (e.target.innerText === "Send") document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(html)}); });`),
    [click("Send"), click("Next")], { watched: false, have });
  assert.deepStrictEqual(again.log, ["popup:Pay fee", "send"]);
  assert.ok(again.error);
});

test("Every time waits a few seconds for the popup and goes on without it", async () => {
  const html = popup("Fee due 200");
  const have = [{ id: "a", often: "always", step_key: "Send", signature: await sigOf(html), steps: [click("Pay fee")] }];
  const late = await run(PAGE("", `setTimeout(() => document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(html)}), 1500);`), [click("Send")], { watched: false, have });
  assert.ifError(late.error);
  assert.deepStrictEqual(late.log, ["popup:Pay fee", "send"]);
  const none = await run(PAGE(""), [click("Send")], { watched: false, have });
  assert.ifError(none.error);
  assert.deepStrictEqual(none.log, ["send"]);
});

test("a step whose button is gone is done by the person, once, and that way again later", async () => {
  const moved = PAGE('<button onclick="did(\'dispatch\')">Dispatch parcel</button>');
  const { error, log, kept } = await run(moved, [click("Ship it"), click("Next")], );   // the next step is there, so the run first offers to skip it
  assert.ok(error && error.forkPause);
  assert.deepStrictEqual([log, kept], [[], []]);
  const byHand = await run(moved, [click("Ship it")], { person: async (page) => {
    await page.locator("#__conxa_handover_banner__").waitFor();
    await page.getByText("Move this bar").click();
    await page.getByRole("button", { name: "Dispatch parcel" }).click();
    await bar(page, "Done");
    await bar(page, "Every time");
  } });
  assert.ifError(byHand.error);
  assert.deepStrictEqual(byHand.log, ["dispatch"]);
  assert.strictEqual(byHand.kept[0].signature, null);
  const have = [{ id: "b", often: "always", step_key: "Ship it", signature: null, steps: [click("Dispatch parcel")] }];
  const later = await run(moved, [click("Ship it")], { watched: false, have });
  assert.ifError(later.error);
  assert.deepStrictEqual(later.log, ["dispatch"]);
  // Never in place of a step that cannot be undone, and never for a script or a hand-over step.
  const risky = await run(moved, [click("Ship it", { destructive: true })], { watched: false, have });
  assert.deepStrictEqual(risky.log, []);
  assert.ok(risky.error);
  assert.deepStrictEqual(learned.usable([{ step_key: "x", steps: [{ type: "navigate" }] }, { step_key: "x", steps: [] }]), []);
});

test("a run parked for the person never does their step again when it goes on", async () => {
  const { error, log } = await run(PAGE(""), [click("Send"), click("Next")], { inputs: { __handover_did_1: true } });
  assert.ifError(error);
  assert.deepStrictEqual(log, ["next"]);
});

// handover_steps.json is what the app's compiler made of handover_recording.json (conxa-cloud/tests/test_learned_steps.py
// builds the same): a reason typed, a button in a frame, then Continue.
test("steps the app built from a recorded hand-over do the same thing on the page, frame and typing included", async () => {
  const box = '<label>Reason <input id="reason" name="reason" oninput="window.typed = this.value"></label><iframe name="terms" src="/inner"></iframe>';
  const html = popup("Why are you here?", "<button data-x>Continue</button>", box);
  const have = [{ id: "a", often: "sometimes", step_key: "Send", signature: await sigOf(html), steps: require("../fixtures/handover_steps.json") }];
  const frame = '<button id="agree" onclick="parent.did(\'agree\'); this.remove()">I agree</button>';
  const { error, log } = await run(PAGE(html, 'document.querySelector("[data-x]").addEventListener("click", () => did(window.typed));'), [click("Send")], { watched: false, have, frame });
  assert.ifError(error);
  assert.deepStrictEqual(log, ["agree", "Quarterly audit", "popup:Continue", "send"]);
});

const waitBar = (page) => page.locator("#__conxa_handover_banner__").waitFor();

test("a code, a card detail or a number is never kept, however the box is called", async () => {
  for (const [box, value] of [['aria-label="Card number"', "4111 1111 1111 1111"], ['aria-label="CVV"', "123"], ['aria-label="Enter it here" autocomplete="one-time-code"', "ABCDEF"],
    ['aria-label="Security" autocomplete="section-pay cc-csc"', "abc"], ['aria-label="Enter it here"', "AB12CD"], ['aria-label="Enter it here"', "G-482913"], ['name="otpCode"', "go"], ['aria-label="Details"', "ABCDE1234F"]]) {
    const { error, kept, warnings } = await run(PAGE(popup("Confirm", undefined, `<input ${box}>`)), [click("Send")], { person: async (page) => {
      await waitBar(page);
      await page.locator("[data-p] input").pressSequentially(value);
      await press(page, "Pay fee");
      await bar(page, "Done");
    } });
    assert.ifError(error);
    assert.deepStrictEqual(kept, [], box);
    assert.match(warnings.join(), /can't be remembered \(a code or card detail was typed\)/);
  }
  const plain = await run(PAGE(popup("Why?", undefined, '<input aria-label="Reason">')), [click("Send")], { person: async (page) => {
    await waitBar(page);
    await page.getByLabel("Reason").pressSequentially("Quarterly audit");
    await pay("Sometimes", "Yes")(page);
  } });
  assert.strictEqual(plain.kept.length, 1);
});

test("what is done after Done is never part of it, and a request sent a moment later asks the second question", async () => {
  const two = popup("Fee", "<button data-x>Continue</button><button data-x>Delete</button>");
  const more = "document.body.insertAdjacentHTML('beforeend', '<button style=\"position:fixed;top:300px;z-index:9\" onclick=\"did(1)\">Proceed</button>')";
  const after = await run(PAGE(two), [click("Send")], { person: async (page) => {
    await waitBar(page);
    await press(page, "Continue");
    await bar(page, "Done");
    await page.locator("#__conxa_handover_banner__").getByRole("button", { name: "Sometimes" }).waitFor();
    await page.evaluate(more);
    await page.getByRole("button", { name: "Proceed" }).click();
    await bar(page, "Sometimes");
  } });
  assert.ifError(after.error);
  assert.deepStrictEqual(after.kept, []);
  assert.match(after.warnings.join(), /something was done after Done/);
  const slow = await run(PAGE(popup("Fee", "<button data-x>Continue</button><button data-x>Delete</button>"), 'document.querySelector("[data-x]").addEventListener("click", () => setTimeout(() => fetch("http://desk.test/pay", { method: "POST" }), 1500));'),
    [click("Send")], { person: async (page) => {
      await waitBar(page);
      await press(page, "Continue");
      await bar(page, "Done");
      await bar(page, "Sometimes");
      await bar(page, "Yes");   // asked only when something was sent
    } });
  assert.ifError(slow.error);
  assert.strictEqual(slow.kept[0].sent, true);
});

test("a learned press that cannot be undone is not pressed again after the run was parked and came back", async () => {
  const html = popup("Fee due 200");
  const have = [{ id: "a", often: "sometimes", step_key: "Send", signature: await sigOf(html), steps: [click("Pay fee", { destructive: true })] }];
  const first = await run(PAGE(html), [click("Send")], { watched: false, have });
  assert.deepStrictEqual(first.inputs.__by_hand, ["a"]);   // server.js carries it over every pause (_producedInputs)
  const back = await run(PAGE(html), [click("Send")], { watched: false, have, inputs: { __by_hand: first.inputs.__by_hand } });
  assert.deepStrictEqual(back.log, []);
  assert.ok(back.error);
  const server = fs.readFileSync(path.join(__dirname, "../../app/server.js"), "utf8");
  assert.doesNotMatch(server, /__by_hand = true/);
});

test("a step the person did as well while the popup was theirs is not done again, and nothing is kept", async () => {
  for (const when of ["before", "after"]) {
    const { error, log, kept } = await run(PAGE(popup("Fee due 200")), [click("Send"), click("Next")], { person: async (page) => {
      await waitBar(page);
      await page.getByText("Move this bar").click();
      await press(page, "Pay fee");
      if (when === "before") await page.getByRole("button", { name: "Send" }).click();
      await bar(page, "Done");
      if (when === "after") {
        await page.locator("#__conxa_handover_banner__").getByRole("button", { name: "Just once" }).waitFor();
        await page.getByRole("button", { name: "Send" }).click();
        await bar(page, "Just once");
      }
    } });
    assert.ifError(error);
    assert.deepStrictEqual(log, ["popup:Pay fee", "send", "next"], when);
    assert.deepStrictEqual(kept, []);
  }
  // A popup's own button may be called the same: that is not the step.
  const second = `document.querySelector("[data-x]").addEventListener("click", () => document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(popup("Send it?", "<button data-x>Send</button>"))}));`;
  const same = await run(PAGE(popup("Fee", "<button data-x>Continue</button><button data-x>Delete</button>"), second), [click("Send")], { person: async (page) => {
    await waitBar(page);
    await press(page, "Continue");
    await press(page, "Send");
    await bar(page, "Done");
    await bar(page, "Just once");
  } });
  assert.deepStrictEqual(same.log, ["popup:Continue", "popup:Send", "send"]);
});
