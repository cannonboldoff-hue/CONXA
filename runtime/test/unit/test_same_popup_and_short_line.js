"use strict";
// PG-45, PG-46 and PG-48 after review (docs/testing/22-PILOT-GATE-RESULTS.md): when a popup is the same one, and what a short
// new line on the page says about a step.
const test = require("node:test");
const assert = require("node:assert");
const { openPage, bundle, click, layer, PAGE, run, bar, deal } = require("../fixtures/batch_e_page");
const { popupInTheWay } = require("../../app/dismiss_patterns");
const { signatureOf, samePopup } = require("../../app/popup_memory");
const { dialogProbe, coverProbe } = require("../../app/page_scripts");

// "The same popup" is all of its words, and its boxes as they stood, not only what a short summary of it shows.
const LONG = (fee) => `<p>${"Please read this notice about your account. ".repeat(8)}</p><p>Fee: Rs ${fee}</p>`;
const withIn = (extra, attr = "") => layer("Notice").replace("<div data-p", `<div data-p ${attr}`).replace("<button data-x>", `${extra}<button data-x>`);
const web = (fee) => withIn(`<x-fee></x-fee><script>document.querySelector("x-fee").attachShadow({ mode: "open" }).innerHTML = "<b>Fee: Rs ${fee}</b>"</script>`);
const marked = 'role="dialog" aria-modal="true"';
test("the same popup is the same words and the same boxes, as they stood", async () => {
  const page = await openPage();
  const seen = async (html) => { await page.setContent(PAGE(html)); return signatureOf(await popupInTheWay(page, click("Send"), {})); };
  for (const [what, before, after] of [
  ["another fee in a web component", web(100), web(90000)],
  ["a box that was not there", withIn(""), withIn('<input placeholder="Reason">')],
  ["a tick box that was not there", withIn(""), withIn("<input type=checkbox>")],
  ["a tick box that is ticked now", withIn("<input type=checkbox>"), withIn("<input type=checkbox checked>")],
  ["another choice in its list", withIn("<select><option>Keep<option>Remove</select>"), withIn("<select><option>Keep<option selected>Remove</select>")],
  ["another amount in its box", withIn('<input value="100">'), withIn('<input value="90000">')],
  ]) {
    const first = await seen(before);
    assert.ok(samePopup(first, await seen(before)), `${what}: unchanged`);
    assert.ok(!samePopup(first, await seen(after)), what);
  }
  await page.close();
});

test("what was done about a popup is not done on one with another fee far down its text", async () => {
  const first = await run(PAGE(withIn(LONG(100))), [click("Send")], { person: deal("Sometimes") });
  const have = [{ id: "a", often: "sometimes", step_key: "Send", signature: first.kept[0].signature, steps: [click("Got the hours")] }];
  const same = await run(PAGE(withIn(LONG(100))), [click("Send")], { watched: false, have });
  assert.deepStrictEqual(same.log, ["popup:Got the hours", "send"]);
  const other = await run(PAGE(withIn(LONG(90000))), [click("Send")], { watched: false, have });
  assert.deepStrictEqual(other.log, []);
  assert.match(other.error.message, /Notice/);
});

test("a marked popup that is asked about is another one when a fee far down its text is another", async () => {
  const asked = async (fee) => (await run(PAGE(withIn(LONG(fee), marked)), [click("Send")])).error.info.signature;
  const first = await asked(100);
  assert.ok(samePopup(first, await asked(100)));
  assert.ok(!samePopup(first, await asked(90000)));
});

test("a marked popup that is asked about is another one when a box in it is, or stands differently", async () => {
  // One with a list to pick from is handed over (its buttons cannot answer it), the others are asked about.
  const asked = async (box) => {
    const { error, kept } = await run(PAGE(withIn(box, marked)), [click("Send")], { person: box.includes("<select") ? deal("Sometimes") : null });
    return error ? error.info.signature : kept[0].signature;
  };
  await Promise.all([ // together: each run waits out its press first
    ["another choice in its list", "<select><option>Keep<option>Remove</select>", "<select><option>Keep<option selected>Remove</select>"],
    ["another amount in a box that is only read", '<input aria-label="Amount" readonly value="100">', '<input aria-label="Amount" readonly value="90000">'],
    ["a tick box that is ticked now", "<input type=checkbox>", "<input type=checkbox checked>"],
    ["a tick box that was not there", "", "<input type=checkbox>"],
  ].map(async ([what, before, after]) => {
    const [first, again, other] = await Promise.all([before, before, after].map(asked));
    assert.ok(samePopup(first, again), `${what}: unchanged`);
    assert.ok(!samePopup(first, other), what);
  }));
});

test("what a password box holds is never part of what is read about a popup, marked or not", async () => {
  const page = await openPage();
  for (const [attr, probe, arg] of [[marked, dialogProbe, true], ["", coverProbe, undefined]]) {
    await page.setContent(PAGE(withIn('<input type=password value="s3cret">', attr)));
    const seen = attr ? await page.evaluate(probe, arg) : await page.locator("button", { hasText: "Send" }).evaluate(probe, arg);
    assert.deepStrictEqual(seen.boxes, [["INPUT", "password", "", ""]]);
    assert.ok(!JSON.stringify(seen).includes("s3cret"));
  }
  await page.close();
});

test("a popup the person only ticked something in is still there: nothing is asked about or kept", async () => {
  const { error, kept, log } = await run(PAGE(withIn("<input type=checkbox id=tick>")), [click("Send")], { watched: true, person: async (page) => {
    await page.locator("#__conxa_handover_banner__").waitFor({ timeout: 20000 });
    await page.locator("#tick").click();
    await bar(page, "Done");
  } });
  assert.ok(error && !error.handoverPause, "the bar never asks how often to do what did not close it");
  assert.deepStrictEqual([kept, log], [[], []]);
});

test("a pick from a list whose check fails under a popup is not handed over to be done again (PG-46 is for typing only)", async () => {
  const list = { type: "select", source_step_key: "State", intent: "Pick the state", selector: 'internal:role=combobox[name="State"]', value: "Approved",
    identity_bundle: { ...bundle("combobox", "State"), fingerprint: { role: "combobox", tag: "select", aria_label: "State" } },
    validation: { assertions: [{ type: "selector_present", target: "#never", required: true, timeout_ms: 400 }] } };
  const { phases, error } = await run(PAGE('<select aria-label="State"><option>Open<option>Approved</select>',
    `document.querySelector("select").addEventListener("change", () => { did("changed"); document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(layer("State changed"))}); });`), [list]);
  assert.deepStrictEqual(phases.filter((p) => p.waiting), []);
  assert.ok(!error.decisionDialog && !error.unknownOverlay, error.message);
});

// ── PG-45: a press whose only visible result is a short line ────────────────────────────────────────────────────────

const LINE = { assertions: [{ type: "state_changed", required: true, timeout_ms: 1200 }] };
const press = (says, over = {}, script = "") => run(PAGE("<p>Updated 09:59</p><p id=a>just now</p><p id=s></p>",
  `const put = (id, words) => { document.getElementById(id).innerText = words; }; did = (w) => { log.push(w); if (w === "send") { ${says} } }; ${script}`), [click("Send", { validation: LINE, ...over }), click("Next")], { watched: false }); // Next: the last press is held to more than its own check

test("a short new line is a change of the page and proves nothing: the step is \"couldn't confirm\" (PG-45)", async () => {
  for (const words of ["Old drafts deleted", "Not saved", "Loading"]) {
    const { error, log, proof } = await press(`put("s", "${words}")`);
    assert.ifError(error);
    assert.deepStrictEqual([log, proof], [["send", "next"], "couldnt_confirm"], words);
  }
  const chat = await press("", {}, 'setTimeout(() => put("s", "Priya is typing"), 700)'); // not from the press at all
  assert.ok(chat.error || chat.proof === "couldnt_confirm");
});

test("a short new line never proves a step that can't be undone: the run stops there, pressed once (PG-45)", async () => {
  const { error, log } = await press('put("s", "Not saved")', { destructive: true, run_without_asking: true });
  assert.deepStrictEqual(log, ["send"]);
  assert.strictEqual(error.couldntConfirm, true, error.message);
});

test("a real change that comes after the short line still proves the step (PG-45)", async () => {
  const { error, proof } = await press('put("s", "Loading"); setTimeout(() => put("s", "All of the old drafts of this account are deleted now"), 500)');
  assert.ifError(error);
  assert.strictEqual(proof, "proven");
});

test("a clock, a count or a reworded line is no change at all (PG-45)", async () => {
  for (const says of ['document.querySelector("p").innerText = "Updated 10:00"', 'put("a", "2 min ago")', 'put("s", "14")']) {
    const { error } = await press(says);
    assert.match(error.message, /state_changed/, says);
  }
});
