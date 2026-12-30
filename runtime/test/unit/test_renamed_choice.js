"use strict";
// MD-48: a recorded drop-down choice that was renamed on the site.
const { KINDS, stepOf, open, fail, renamed, neverAlone } = require("../fixtures/renamed_choice_cases"); // first: it sets the waits
const test = require("node:test");
const assert = require("node:assert");
const pickMemory = require("../../app/popups/pick_memory");

renamed("drawn");
renamed("native");
neverAlone("native");

test("drawn: a slow list that shows a near choice first still gets the recorded one", async () => {
  const page = await open("drawn", ["Prospecting (old)"]);
  await page.evaluate(() => {
    let n = 0;
    const t = setInterval(() => { save.dataset.n = String(++n); save.textContent = `Save ${n}`; if (n > 14) { clearInterval(t); l.children[0].textContent = "Prospecting"; } }, 100);
  });
  assert.strictEqual(await fail(page, [stepOf("drawn")], {}), null);
  assert.strictEqual(await KINDS.drawn.value(page), "Prospecting");
  await page.close();
});

test("a choice added by the site is the kept answer to a value that fits two recorded ones", async () => {
  const step = stepOf("drawn", { value: "Pro" });
  step.handler_hints.choice.options.push({ label: "Proposal", value: "Proposal", selector: "[data-value='Proposal']" });
  const page = await open("drawn", ["Prospecting (new)", "Proposal"]);
  assert.strictEqual(await fail(page, [step], { savedPicks: { [pickMemory.keyOf("stage", "Pro")]: "Prospecting (new)" } }), null);
  assert.strictEqual(await KINDS.drawn.value(page), "Prospecting (new)");
  await page.close();
});
