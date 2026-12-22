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
