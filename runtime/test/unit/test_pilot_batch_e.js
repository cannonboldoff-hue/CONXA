"use strict";
// PG-46 to PG-51 (docs/testing/22-PILOT-GATE-RESULTS.md): a confirmed suggestion pick, and popups the site did not mark.
const test = require("node:test");
const assert = require("node:assert");
const { openPage, click, fill, layer, PAGE, EMPTIES, run, deal } = require("../fixtures/batch_e_page");
const { HANDLERS } = require("../../app/handlers");

// ── PG-51: "Yes, pick the one that shows it" ────────────────────────────────────────────────────────────────────────

// The step as BSE's company box was built (its own address, a place in the list, is not what finds it).
const pick = (over = {}) => ({ type: "click", selector: "//ul/li[1]", on_missing: "ask", ...over,
  handler_hints: { suggestion_input: "company" },
  identity_bundle: { signals: [{ engine: "xpath", selector: "//ul/li[1]", durability: 0.01 }], fingerprint: { role: "option", tag: "li", inner_text: "Wipro Ltd" }, frame_chain: [] },
  entity_binding: { container_selector: '[role="listbox"] > [role="option"]', identifier: "{{company}}", source: "input", confirmed: true, match: "contains", self_target: true, position: 0 } });
const LIST = (rows) => `<ul role="listbox"></ul><script>setTimeout(() => { document.querySelector("ul").innerHTML = ${JSON.stringify(rows.map((r) => `<li role="option" onclick="(window.p = window.p || []).push(this.innerText)">${r}</li>`).join(""))}; }, 600)</script>`;

test("a confirmed suggestion pick waits for the list and presses the one that shows the typed words, once (PG-51)", async () => {
  const page = await openPage();
  await page.setContent(LIST(["Wipro Ltd WIPRO INE075A01022", "Reliance Industries Ltd RELIANCE INE002A01018"]));
  await HANDLERS.click(page, pick(), { company: "INE002A01018" });
  assert.deepStrictEqual(await page.evaluate(() => window.p), ["Reliance Industries Ltd RELIANCE INE002A01018"]);
  await page.close();
});

test("a confirmed suggestion pick with none or several fitting presses nothing", async () => {
  const page = await openPage();
  for (const company of ["Reliance", "Infosys"]) {
    await page.setContent(LIST(["Reliance Power Ltd", "Reliance Industries Ltd"]));
    await assert.rejects(() => HANDLERS.click(page, pick(), { company }), (e) => e.entityNotFound === true && e.entitySeveral === (company === "Reliance"));
    assert.strictEqual(await page.evaluate(() => window.p), undefined);
  }
  await page.close();
});

test("a confirmed suggestion pick waits for a list that is still filling: a second match that comes late presses nothing", async () => {
  const page = await openPage();
  await page.setContent(`${LIST(["Reliance Power Ltd"])}<script>setTimeout(() => { const li = document.querySelector("li").cloneNode(); li.innerText = "Reliance Industries Ltd"; document.querySelector("ul").append(li); }, 1300)</script>`);
  await assert.rejects(() => HANDLERS.click(page, pick(), { company: "Reliance" }), (e) => e.entitySeveral === true && !e.mayHaveActed);
  assert.strictEqual(await page.evaluate(() => window.p), undefined);
  await page.close();
});

// ── PG-46 to PG-50: a popup the site did not mark ───────────────────────────────────────────────────────────────────

test("a popup the site did not mark: the app hears of the wait at once, and the person is asked how often (PG-47, PG-48)", async () => {
  let atBar = null;
  const { error, log, kept, phases } = await run(PAGE(layer("Office hours")), [click("Send")], { person: async (page, seen) => {
    await page.locator("#__conxa_handover_banner__").waitFor({ timeout: 20000 });
    atBar = seen.filter((p) => p.waiting);
    await deal("Sometimes")(page);
  } });
  assert.ifError(error);
  assert.deepStrictEqual(atBar, [{ phase: "step_1_handover_start", step: 1, waiting: "popup" }]);
  assert.strictEqual(phases[phases.length - 1].phase, "step_1_click_start"); // the step's own line again
  assert.deepStrictEqual(log, ["popup:Got the hours", "send"]);
  assert.strictEqual(kept.length, 1);
  assert.deepStrictEqual([kept[0].often, kept[0].signature.button_labels], ["sometimes", ["Got the hours"]]);
});

test("what was done about such a popup is done again later, and never on another one (PG-48)", async () => {
  const first = await run(PAGE(layer("Office hours")), [click("Send")], { person: deal("Every time") });
  const have = [{ id: "a", often: "always", step_key: "Send", signature: first.kept[0].signature, steps: [click("Got the hours")] }];
  const later = `setTimeout(() => document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(layer("Office hours"))}), 900);`;
  for (const html of [PAGE(layer("Office hours")), PAGE("", later)]) { // there already, and a moment late
    const again = await run(html, [click("Send")], { watched: false, have });
    assert.ifError(again.error);
    assert.deepStrictEqual(again.log, ["popup:Got the hours", "send"]);
  }
  const other = await run(PAGE(layer("Fee due")), [click("Send")], { watched: false, have });
  assert.deepStrictEqual(other.log, []);
  assert.match(other.error.message, /Fee due/);
});

test("a popup that empties the box is named, and the box is filled after the person closed it (PG-46)", async () => {
  const alone = await run(PAGE(layer("Office hours"), EMPTIES), [fill()], { watched: false });
  assert.match(alone.error.message, /Office hours/);
  const { error, log, name } = await run(PAGE(layer("Office hours"), EMPTIES), [fill(), click("Next")], { person: deal("Just once") });
  assert.ifError(error);
  assert.deepStrictEqual([log, name], [["popup:Got the hours", "next"], "Asha"]);
});

test("a box that does not keep its words with no popup up is still that failure (PG-46)", async () => {
  const { error } = await run(PAGE("", `document.querySelector("input").addEventListener("input", (e) => { e.target.value = ""; });`), [fill()], { watched: false });
  assert.match(error.message, /did not keep what was typed/);
});

test("a recorded close that meets another popup says nothing ran, and that popup is put to the person (PG-50)", async () => {
  const gone = { type: "try_dismiss", source_step_key: "x", intent: "Close the notice", candidates: ["[data-x]"], popup: "f".repeat(64), identity_bundle: { frame_chain: [] },
    validation: { assertions: [{ type: "selector_absent", target: "[data-x]", required: true, timeout_ms: 400 }] } };
  const alone = await run(PAGE(layer("Office hours")), [gone, click("Send")], { watched: false });
  assert.deepStrictEqual(alone.log, []);
  assert.match(alone.error.message, /Office hours/);
  assert.doesNotMatch(alone.error.message, /The step ran/);
  const asked = await run(PAGE(layer("Office hours")), [gone, click("Send")], { person: deal("Just once") });
  assert.ifError(asked.error);
  assert.deepStrictEqual(asked.log, ["popup:Got the hours", "send"]);
  assert.ok(asked.warnings.some((w) => /Office hours.*left open/.test(w)));
});
