"use strict";
// The live page must name an <input>'s role the way the recorder did (bridge.js::implicitAriaRole). A Drive upload's
// hidden file box was recorded as "button" and read live as "textbox": its one exact match scored 0.2 and was refused,
// costing ~13 s of retries and a recovery pass on every run.

const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const pageScripts = require("../../app/page_scripts");
const { resolve } = require("../../app/resolver");

const CASES = { file: "button", reset: "button", submit: "button", range: "slider", search: "searchbox", number: "spinbutton", text: "textbox" };

test("an input's live role matches the recorder's for every type", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(Object.keys(CASES).map((t) => `<input type="${t}" id="i_${t}">`).join(""));
    for (const [type, role] of Object.entries(CASES)) {
      const d = await page.locator(`#i_${type}`).evaluate(pageScripts.extractDescriptor);
      assert.strictEqual(d.role, role, type);
    }
  } finally {
    await browser.close();
  }
});

test("a uniquely matched file box recorded as a button resolves", () => {
  const SIG = { engine: "attr", selector: 'input[type="file"]', durability: 0.96 };
  const node = { role: "button", inputType: "file", name: "", text: "", testid: "" };
  const fp = { role: "button", tag: "input", input_type: "file" };
  const r = resolve([SIG], fp, { queryAll: (s) => (s === SIG.selector ? [node] : []) }, {});
  assert.strictEqual(r.node, node);
});
