"use strict";
// The live page must name an <input>'s role the way the recorder did (bridge.js::implicitAriaRole). A Drive upload's
// hidden file box was recorded as "button" and read live as "textbox": its one exact match scored 0.2 and was refused,
// costing ~13 s of retries and a recovery pass on every run.

const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const pageScripts = require("../../app/page_scripts");
const { resolve } = require("../../app/page/resolver");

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

// EZ-97 follow-up: a step recorded on the span itself must not lose to a look-alike once the span is read as its link,
// and a span that is a control of its own is never read as the link.
test("a recorded span inside a link stays as good a match as its look-alike outside", async () => {
  const sha = (t) => require("node:crypto").createHash("sha256").update(t).digest("hex");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<a href="#r"><span id="x" class="w">Quarterly report</span></a><p><span class="w">Quarterly report</span></p>
      <a href="#o">${["data-test", "data-cy", "onclick", "tabindex"].map((a) => `<span class="own" ${a}="1">Own</span>`).join("")}</a>`);
    await page.evaluate(() => document.getElementById("x").removeAttribute("id"));
    const read = async (l) => {
      const d = await l.evaluate(pageScripts.extractDescriptor);
      return { ...d, stableHash: sha(d._hashPayload), legacyStableHash: d._legacyHashPayload ? sha(d._legacyHashPayload) : undefined };
    };
    const nodes = [await read(page.locator(".w").nth(0)), await read(page.locator(".w").nth(1))];
    assert.strictEqual(nodes[0].tag, "a");
    const SIG = { engine: "text", selector: "text=Quarterly report", durability: 0.6 };
    const fp = { tag: "span", inner_text: "Quarterly report", stable_hash: sha("span||Quarterly report") };
    assert.strictEqual(resolve([SIG], fp, { queryAll: () => nodes }, {}).ambiguous, true);
    for (const own of await page.locator(".own").all()) assert.strictEqual((await read(own)).tag, "span");
  } finally {
    await browser.close();
  }
});
