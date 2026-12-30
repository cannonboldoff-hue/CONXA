"use strict";
// A person's answer to a popup nobody recorded is kept and repeated on later runs, a scheduled one too. Never a button
// that can't be undone or changes data, never a popup with a password box.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.CONXA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-popup-memory-"));
process.env.CONXA_DIR = process.env.CONXA_DATA_DIR;
process.env.CONXA_GATE = "0";

const test = require("node:test");
const assert = require("node:assert");

const fork = require("../../app/popups/fork");
const mem = require("../../app/popups/popup_memory");
const { runPlan, askAboutBlockingPopup } = require("../../app/run");
const { validateForkAnswer } = require("../../app/popups/fork_pause");

const RATE = { title: "Rate us?", text: "How are we doing?", controls: [{ name: "Not now" }, { name: "Rate" }] };
const REASON = {
  title: "Why are you here?", text: "Tell us.", controls: [{ name: "Continue" }],
  hasFields: true, fields: [{ label: "Reason", kind: "text", by: "label" }], blocks: true,
};
const answer = (probe, choice, fills = {}) => ({ signature: mem.signatureOf(probe), choice, fills });

function mockPage(probe) {
  const page = {
    gotos: [], clicked: [], filled: [], probe,
    waitForLoadState: async () => {},
    context: () => ({ on: () => {} }),
    url: () => "https://x.test",
    evaluate: async () => page.probe,
    goto: async (url) => { page.gotos.push(url); },
    locator: () => ({
      last: () => ({
        getByRole: (role, opts) => ({ first: () => ({ click: async () => { page.clicked.push(opts.name); page.probe = null; } }) }),
        getByLabel: (label) => ({ first: () => ({ fill: async (text) => { page.filled.push([label, text]); } }) }),
      }),
    }),
  };
  return page;
}
const run = (page, extra) => runPlan(page, [{ type: "navigate", url: "https://x.test/next" }], {}, 0, "popup-memory", { tracker: { emit: () => {} }, ...extra });

test("a saved answer matches the same popup only", () => {
  const saved = [answer(RATE, "Not now")];
  assert.ok(mem.match(saved, RATE));
  assert.strictEqual(mem.match(saved, { ...RATE, title: "Delete account?" }), null);
  assert.strictEqual(mem.match(saved, { ...RATE, controls: [{ name: "Not now" }] }), null);
  assert.strictEqual(mem.match(saved, { ...RATE, hasPassword: true }), null);
  assert.strictEqual(mem.match(saved, null), null);
});

test("an answer that changes data or can't be undone is never repeated", () => {
  const replace = { title: "File exists", controls: [{ name: "Replace" }, { name: "Cancel" }] };
  assert.strictEqual(mem.match([answer(replace, "Replace")], replace), null);
  const send = { title: "Ready?", controls: [{ name: "Send" }, { name: "Not now" }] };
  assert.strictEqual(mem.match([answer(send, "Not now")], send), null);
  assert.strictEqual(fork.mayReplay({ title: "Delete this item?", button_labels: ["OK", "Cancel"] }, "OK"), false);
  assert.strictEqual(fork.mayReplay({ title: "Delete this item?", button_labels: ["OK", "Cancel"] }, "Cancel"), true);
});

test("remember keeps one answer per popup, newest wins, and refuses a risky one", () => {
  const dir = process.env.CONXA_DATA_DIR;
  assert.strictEqual(mem.remember(dir, "ws", "wf", answer(RATE, "Rate")), true);
  assert.strictEqual(mem.remember(dir, "ws", "wf", answer(RATE, "Not now")), true);
  assert.deepStrictEqual(mem.load(dir, "ws", "wf").map((a) => a.choice), ["Not now"]);
  const del = { title: "Sure?", controls: [{ name: "Delete" }, { name: "Cancel" }] };
  assert.strictEqual(mem.remember(dir, "ws", "wf", answer(del, "Delete")), false);
});

test("the next run answers the popup before the step, with nobody watching", async () => {
  const page = mockPage(RATE);
  const result = await run(page, { popupAnswers: [answer(RATE, "Not now")], scheduled: true });
  assert.deepStrictEqual(page.clicked, ["Not now"]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/next"]);
  assert.ok(result.warnings.some((w) => /as chosen before/.test(w)));
});

test("saved text is typed into the popup's box before the button", async () => {
  const page = mockPage(REASON);
  await run(page, { popupAnswers: [answer(REASON, "Continue", { Reason: "monthly filing" })] });
  assert.deepStrictEqual(page.filled, [["Reason", "monthly filing"]]);
  assert.deepStrictEqual(page.clicked, ["Continue"]);
});

test("a dry run clicks nothing", async () => {
  const page = mockPage(RATE);
  await run(page, { popupAnswers: [answer(RATE, "Not now")], dryRun: true });
  assert.deepStrictEqual(page.clicked, []);
});

test("a popup with a text box is put to the person with its boxes", async () => {
  assert.strictEqual(fork.isAskablePopup(REASON), true);
  assert.strictEqual(fork.isAskablePopup({ ...REASON, hasPassword: true }), false);
  assert.strictEqual(fork.isAskablePopup({ ...REASON, otherFields: true }), false);
  const ctx = { answerPopups: true, tracker: { emit: () => {} }, slug: "s" };
  await assert.rejects(
    askAboutBlockingPopup(ctx, { warnings: [] }, { type: "click" }, mockPage(REASON), 0, {}),
    (err) => err.forkPause === true && err.info.fields[0].label === "Reason" && err.info.acted === false,
  );
});

test("the person's typed text is typed on resume, then the step runs", async () => {
  const page = mockPage(REASON);
  await runPlan(page, [{ type: "navigate", url: "https://x.test/a" }],
    { __fork_choice_0: "Continue", __fork_agent_0: 1, __fork_fills_0: { Reason: "audit" } }, 0, "popup-memory",
    { tracker: { emit: () => {} }, answerPopups: true });
  assert.deepStrictEqual(page.filled, [["Reason", "audit"]]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/a"]);
});

test("only text for offered boxes is accepted", () => {
  const got = validateForkAnswer({ choice: "Continue", fills: { Reason: "x".repeat(900), Other: "no" } }, ["Continue"], REASON.fields);
  assert.deepStrictEqual(Object.keys(got.fills), ["Reason"]);
  assert.strictEqual(got.fills.Reason.length, 500);
});

test("an answer the admin turned down is deleted once; answering again is remembered", () => {
  const dir = process.env.CONXA_DATA_DIR;
  const signature = { title: "Rate us?", button_labels: ["Not now", "Rate"], field_labels: [], message_tokens: [], exact: "a".repeat(64) };
  const answer = { signature, choice: "Not now" };
  assert.strictEqual(mem.remember(dir, "ws", "turned-down", answer), true);
  assert.strictEqual(mem.drop(dir, "ws", "turned-down", [{ id: "a", signature, choice: "Rate", fills: {} }]), 0); // another answer stays
  assert.strictEqual(mem.drop(dir, "ws", "turned-down", [{ id: "b", ...answer, fills: {} }]), 1);
  assert.deepStrictEqual(mem.load(dir, "ws", "turned-down"), []);
  mem.remember(dir, "ws", "turned-down", answer);
  assert.strictEqual(mem.drop(dir, "ws", "turned-down", [{ id: "b", ...answer, fills: {} }]), 0);
  assert.strictEqual(mem.load(dir, "ws", "turned-down").length, 1);
});

test("an answer is reused only for the same words, and only in the version it was given in (owner, 2026-12-26)", () => {
  const dir = process.env.CONXA_DATA_DIR;
  const box = (message) => mem.signatureOf({ title: "Fee due", text: message, buttons: ["Accept", "Later"], fields: [] });
  assert.ok(box("Pay 100").exact);
  assert.strictEqual(mem.samePopup(box("Pay 100"), box("Pay 100")), true);
  assert.strictEqual(mem.samePopup(box("Pay 100"), box("Pay 900")), false);
  const { exact, ...old } = box("Pay 100");
  assert.strictEqual(mem.samePopup(old, old), false); // kept before the words were compared: asked again
  mem.remember(dir, "ws", "versions", { signature: box("Pay 100"), choice: "Later", version: "1.0.0", often: "always", step_key: "s1" });
  assert.strictEqual(mem.load(dir, "ws", "versions", "1.0.0").length, 1);
  assert.strictEqual(mem.load(dir, "ws", "versions", "1.0.1").length, 0);
});
