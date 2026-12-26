"use strict";
// What a person did during a hand-over: what is kept, and doing it again on the same popup.
const test = require("node:test");
const assert = require("node:assert");
const { click, popup, PAGE, run, bar, press, pay, sigOf } = require("../fixtures/learned_steps_page");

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
