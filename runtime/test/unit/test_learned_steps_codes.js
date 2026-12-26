"use strict";
// Codes and card details typed during a hand-over are never kept.
const test = require("node:test");
const assert = require("node:assert");
const { click, popup, PAGE, run, bar, press, pay, waitBar } = require("../fixtures/learned_steps_page");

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
