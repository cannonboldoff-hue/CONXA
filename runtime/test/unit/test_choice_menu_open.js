"use strict";

const test = require("node:test");
const assert = require("node:assert");

const { _ensureChoiceMenuOpen } = require("../../app/handlers");

// demoqa.com/automation-practice-form regression: a react-select popup listbox renders its
// [role="option"] children ONLY while the menu is open, and the click that opens it lands on a
// role-less, id-less container the recorder discards as noise. So no compiled step ever reopens
// the menu, and select_option's option click could only ever miss.
//
// The recorder now captures the listbox's owner (an [role=combobox][aria-controls=…], falling
// back to the nearest stable-id ancestor) as choice.opener_selector, and this helper clicks it
// when the option is not already on the page. It stays deterministic and zero-LLM: the opener is
// a recorded selector, never a guess.

// Minimal Playwright page double. `present` is the set of selectors currently "in the DOM";
// clicking `opener` adds `reveals` to it.
function fakePage({ present = [], opener = null, reveals = [], clickThrows = false } = {}) {
  const state = new Set(present);
  const calls = { clicked: [], waited: [] };
  const page = {
    calls,
    locator(sel) {
      return {
        count: async () => (state.has(sel) ? 1 : 0),
        first: () => ({
          click: async () => {
            calls.clicked.push(sel);
            if (clickThrows) throw new Error("not clickable");
            if (sel === opener) for (const r of reveals) state.add(r);
          },
          waitFor: async () => {
            calls.waited.push(sel);
            if (!state.has(sel)) throw new Error("timeout");
          },
        }),
      };
    },
  };
  return page;
}

const CHOICE = { kind: "aria_listbox", opener_selector: "#react-select-3-input" };
const OPTION = { value: "NCR", label: "NCR", selector: "#react-select-3-option-0" };

test("clicks the opener when the option is not yet in the DOM", async () => {
  const page = fakePage({ opener: CHOICE.opener_selector, reveals: [OPTION.selector] });
  await _ensureChoiceMenuOpen(page, CHOICE, OPTION);
  assert.deepStrictEqual(page.calls.clicked, [CHOICE.opener_selector]);
  assert.deepStrictEqual(page.calls.waited, [OPTION.selector]);
});

test("does nothing when the menu is already open", async () => {
  const page = fakePage({ present: [OPTION.selector], opener: CHOICE.opener_selector });
  await _ensureChoiceMenuOpen(page, CHOICE, OPTION);
  assert.deepStrictEqual(page.calls.clicked, [], "must not re-toggle an open menu shut");
});

test("no opener recorded is a no-op, not an error", async () => {
  // Skills compiled before openers were recorded, and always-visible groups (a native
  // <select>, a radio fieldset), both land here.
  const page = fakePage({ opener: null });
  await _ensureChoiceMenuOpen(page, { kind: "aria_listbox", opener_selector: "" }, OPTION);
  assert.deepStrictEqual(page.calls.clicked, []);
});

test("an unclickable opener is swallowed so the caller's own wait decides the outcome", async () => {
  const page = fakePage({ opener: CHOICE.opener_selector, clickThrows: true });
  await assert.doesNotReject(() => _ensureChoiceMenuOpen(page, CHOICE, OPTION));
});

test("an opener that never reveals the option does not throw", async () => {
  const page = fakePage({ opener: CHOICE.opener_selector, reveals: [] });
  await assert.doesNotReject(() => _ensureChoiceMenuOpen(page, CHOICE, OPTION));
});

test("a missing option selector is a no-op", async () => {
  const page = fakePage({ opener: CHOICE.opener_selector });
  await _ensureChoiceMenuOpen(page, CHOICE, { value: "x", label: "x", selector: "" });
  assert.deepStrictEqual(page.calls.clicked, []);
});

test("a popup option is picked by its words among the live options, never by position or prefix", () => {
  const { liveOptionIndex } = require("../../app/handlers");
  assert.strictEqual(liveOptionIndex("qa", ["enhancement", "duplicate", "qa"]), 2);
  assert.strictEqual(liveOptionIndex("qa", ["qa\nQuality checks", "bug"]), 0);
  assert.strictEqual(liveOptionIndex("bug", ["bug report", "enhancement"]), -1);
  assert.strictEqual(liveOptionIndex("qa", ["qa", "enhancement", "qa"]), -1);
  assert.strictEqual(liveOptionIndex("", [""]), -1);
});

test("a suggestion is picked only when exactly one option contains the typed value", async () => {
  const path = require("path");
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div role="listbox"><div role="option" onclick="window.p=1">Asha Rao asha@acme.test</div>' +
      '<div role="option" onclick="window.p=2">Kiran N kiran@acme.test</div></div>');
    const step = { type: "click", handler_hints: { suggestion_input: "to" } };
    await HANDLERS.click(page, step, { to: "kiran" });
    assert.strictEqual(await page.evaluate(() => window.p), 2);
    await assert.rejects(() => HANDLERS.click(page, step, { to: "acme" }), /more than one/);
  } finally { await browser.close(); }
});

test("a list that is still filling is waited for: a second match that comes late stops the pick, nothing pressed", async () => {
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const fill = (late) => page.setContent('<input role="combobox"><div role="listbox"></div><script>window.p = [];'
      + `[["Reliance Power Ltd", 0], ["${late}", 700]].forEach(([words, ms]) => setTimeout(() => {`
      + 'const o = document.createElement("div"); o.setAttribute("role", "option"); o.innerText = words; o.onclick = () => p.push(words);'
      + 'document.querySelector("[role=listbox]").append(o); }, ms))</script>');
    const hints = { handler_hints: { suggestion_input: "company" } };
    for (const [act, step] of [["click", { type: "click", ...hints }], ["keyboard_shortcut", { type: "keyboard_shortcut", value: "Enter", ...hints }]]) {
      await fill("Reliance Industries Ltd");
      await assert.rejects(() => HANDLERS[act](page, step, { company: "reliance" }), (e) => /more than one/.test(e.message) && e.ambiguous === true && !e.mayHaveActed);
      assert.deepStrictEqual(await page.evaluate(() => window.p), []);
      await fill("Infosys Ltd"); // the late one is another company: the one match is picked, once
      await HANDLERS[act](page, step, { company: "reliance" });
      assert.deepStrictEqual(await page.evaluate(() => window.p), ["Reliance Power Ltd"]);
    }
  } finally { await browser.close(); }
});

test("a list that says it is loading, or lies under a cover, is counted again before the press", async () => {
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const second = 'li("Reliance Industries Ltd", true)';
    for (const [what, script] of [
      ["aria-busy", `ul.setAttribute("aria-busy", "true"); setTimeout(() => { ul.removeAttribute("aria-busy"); ${second}; }, 1800)`],
      ["a loading row", `li("Loading more…"); setTimeout(() => { ul.lastChild.remove(); ${second}; }, 1800)`],
      ["a cover", 'const c = document.createElement("div"); c.style = "position:fixed;inset:0;z-index:9;background:#fff8"; document.body.append(c);'
        + `setTimeout(() => { c.remove(); ${second}; }, 1800)`],
    ]) {
      await page.setContent('<ul role="listbox"></ul><script>window.p = []; { const ul = document.querySelector("ul"); const li = (words, top) => {'
        + 'const o = document.createElement("li"); o.setAttribute("role", "option"); o.innerText = words; o.onclick = () => p.push(words); top ? ul.prepend(o) : ul.append(o); };'
        + `li("Reliance Power Ltd"); ${script} }</script>`);
      await assert.rejects(() => HANDLERS.click(page, { type: "click", handler_hints: { suggestion_input: "company" } }, { company: "reliance" }), (e) => /more than one/.test(e.message) && !e.mayHaveActed, what);
      assert.deepStrictEqual(await page.evaluate(() => window.p), [], what);
    }
  } finally { await browser.close(); }
});

test("a second match that differs only in its number, there once a cover goes, is counted before the press", async () => {
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // The cover goes within the second, and the other row became a second match: the same words, numbers aside.
    await page.setContent('<ul role="listbox"><li role="option">4711-01</li><li role="option">9000-02</li></ul><script>window.p = []; const ul = document.querySelector("ul");'
      + 'ul.onclick = (e) => p.push(e.target.innerText); const c = document.createElement("div"); c.style = "position:fixed;inset:0;z-index:9;background:#fff8";'
      + 'document.body.append(c); setTimeout(() => { c.remove(); ul.lastChild.innerText = "4711-02"; }, 1700)</script>');
    await assert.rejects(() => HANDLERS.click(page, { type: "click", handler_hints: { suggestion_input: "no" } }, { no: "4711" }), (e) => /more than one/.test(e.message) && !e.mayHaveActed);
    assert.deepStrictEqual(await page.evaluate(() => window.p), []);
  } finally { await browser.close(); }
});

test("a list that never stops changing is not picked from", async () => {
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div role="listbox"><div role="option" onclick="window.p=1">QA-EZ</div><div role="option" id="t">0</div></div>'
      + '<script>setInterval(() => { const t = document.getElementById("t"); t.innerText += "a"; }, 200)</script>');
    await assert.rejects(() => HANDLERS.click(page, { type: "click", handler_hints: { suggestion_text: "QA-EZ" } }, {}), (e) => /still loading or changing/.test(e.message) && !e.mayHaveActed);
    assert.strictEqual(await page.evaluate(() => window.p), undefined);
  } finally { await browser.close(); }
});

test("Enter that picked an offered option waits for the list and picks it (EZ-29)", async () => {
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // The list appears late, like a label list fetched after typing; a bare Enter sent first would pick nothing.
    await page.setContent('<input role="combobox"><div id="l"></div><script>setTimeout(() => {' +
      'document.getElementById("l").innerHTML = \'<div role="option" onclick="window.p=1">QA-EZ</div>\'; }, 700)</script>');
    const step = { type: "keyboard_shortcut", value: "Enter", handler_hints: { suggestion_input: "label" } };
    await HANDLERS.keyboard_shortcut(page, step, { label: "QA-EZ" });
    assert.strictEqual(await page.evaluate(() => window.p), 1);
    await page.evaluate(() => { window.p = 0; });
    await HANDLERS.keyboard_shortcut(page, step, { label: "" });   // a box left empty picks nothing
    assert.strictEqual(await page.evaluate(() => window.p), 0);
  } finally { await browser.close(); }
});

test("Enter after a fixed typed text waits for the list and picks the option holding the recorded words (EZ-74)", async () => {
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<input role="combobox"><div id="l"></div><script>setTimeout(() => {' +
      'document.getElementById("l").innerHTML = \'<div role="option" onclick="window.p=1">QA-EZ-F2 (New label)</div>\'; }, 700)</script>');
    // No input name (typed as fixed text, or the input was given up later): the recorded words are what is picked.
    const step = { type: "keyboard_shortcut", value: "Enter", handler_hints: { suggestion_input: "", suggestion_text: "QA-EZ-F2" } };
    await HANDLERS.keyboard_shortcut(page, step, {});
    assert.strictEqual(await page.evaluate(() => window.p), 1);
  } finally { await browser.close(); }
});

test("an Enter pick that has lost its words fails the step and presses no Enter (EZ-74)", async () => {
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<input role="combobox" onkeydown="window.k = (window.k || 0) + 1">');
    await page.focus("input");
    const flagged = (extra) => ({ type: "keyboard_shortcut", value: "Enter", handler_hints: { suggestion_after_typed: true, ...extra } });
    await assert.rejects(() => HANDLERS.keyboard_shortcut(page, flagged({}), {}), /could not be found/);
    await assert.rejects(() => HANDLERS.keyboard_shortcut(page, flagged({ suggestion_input: "label" }), { label: "" }), /could not be found/);   // a list row with no value
    assert.strictEqual(await page.evaluate(() => window.k || 0), 0);
  } finally { await browser.close(); }
});

test("a click pick that has lost its words fails the step and never clicks the recorded option (MD-22)", async () => {
  const { chromium } = require("playwright");
  const { HANDLERS } = require("../../app/handlers");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div role="listbox"><div role="option" onclick="window.p=(window.p||0)+1">SBI Mutual Fund</div></div>');
    const step = { type: "click", handler_hints: { suggestion_after_typed: true, suggestion_input: "", suggestion_text: "" },
      identity_bundle: { signals: [{ engine: "css-structural", selector: "[role=option]", durability: 0.5 }] } };
    await assert.rejects(() => HANDLERS.click(page, step, {}), /could not be found/);
    assert.strictEqual(await page.evaluate(() => window.p || 0), 0);
  } finally { await browser.close(); }
});

test("a value recorded as a number must read back as a number", async () => {
  const { readExtractValue } = require("../../app/handlers");
  const loc = (t) => ({ innerText: async () => t });
  assert.strictEqual(await readExtractValue(loc("7,276,000"), { expect: "number" }), "7,276,000");
  assert.strictEqual(await readExtractValue(loc("Rs 1,49,999.50"), { expect: "number" }), "Rs 1,49,999.50");
  await assert.rejects(() => readExtractValue(loc("Vidarbha"), { expect: "number" }), /not a number/);
});
