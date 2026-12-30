"use strict";
// MD-12, MD-14: a value with no identity of its own is found by the words beside it. The step is MW3c's: its only signal
// is the recorded absolute XPath, which lands elsewhere (or nowhere) on the next record. Run in real Chromium.

const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { resolveStep } = require("../../app/resolution");
const { withLocator, PRIMARY } = require("../../app/page/locators");

const readStars = {
  type: "extract", selector: "xpath=/html[1]/body[1]/div[1]/strong[1]", output_name: "stars",
  extract: { source: "text", caption: "stars" },
  identity_bundle: {
    signals: [{ engine: "xpath", selector: "/html[1]/body[1]/div[1]/strong[1]", durability: 0.01, orthogonality_class: "structural", unique_at_compile: true }],
    fingerprint: { role: "strong", tag: "strong", inner_text: "", css_class_tokens: [], anchor_phrases: [] },
    frame_chain: [],
  },
};

const readPhone = { ...readStars, output_name: "phone", extract: { source: "text", caption: "Phone" },
  identity_bundle: { ...readStars.identity_bundle, fingerprint: { role: "link", tag: "a", inner_text: "", css_class_tokens: [], anchor_phrases: [] } } };

test("an empty field never gives another record's value, and a page too long to check is refused", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const refused = async (html, how) => {
      await page.setContent(html);
      await assert.rejects(resolveStep(page, readPhone, {}), (e) => e[how] === true, html.slice(0, 80));
    };
    // This record's phone is empty; a related contact shows one under the same words.
    await refused(`<section><div><span>Phone</span> <a></a></div></section>` +
      `<aside><h3>Related contacts</h3><div><span>Phone</span> <a>555-9999</a></div></aside>`, "ambiguous");
    // The empty box sits between the words and somebody else's value.
    await refused(`<div><span>Phone</span> <a></a> <div><a>555-9999</a></div></div>`, "resolveMiss");
    // The second field with these words sits past the elements a run checks.
    await refused(`<div><span>Phone</span> <a>111</a></div><div>${"<a>x</a>".repeat(2100)}</div>` +
      `<div><span>Phone</span> <a>222</a></div>`, "ambiguous");
    // A title with the same words is not a second field.
    await page.setContent(`<h3>Phone</h3><div><span>Phone</span> <a>222-0002</a></div>`);
    assert.strictEqual(await (await resolveStep(page, readPhone, {})).innerText(), "222-0002");
  } finally {
    await browser.close();
  }
});

test("the value beside the recorded words is read, one or nothing, and a retry never reads the recorded place", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    // The recorded place (div[1]/strong) now holds the watchers.
    await page.setContent(`<div><strong>69</strong> watching</div><div><strong>1.2k</strong> stars</div>` +
      `<div style="display:none"><strong>1.2k</strong> stars</div>`);
    assert.strictEqual(await (await resolveStep(page, readStars, {})).innerText(), "1.2k");

    await page.setContent(`<div><strong>69</strong> watching</div>`);
    await assert.rejects(resolveStep(page, readStars, {}), (e) => e.resolveMiss === true);
    // Recovery's transient retry hands the step its selector string; a caption read still goes by the caption.
    const retry = { ...readStars, _explicit_selector: readStars.selector };
    await assert.rejects(withLocator(page, retry, {}, PRIMARY, 300, async () => assert.fail("read the recorded place")));

    await page.setContent(`<div><strong>1</strong> stars</div><div><strong>2</strong> stars</div>`);
    await assert.rejects(resolveStep(page, readStars, {}), (e) => e.ambiguous === true);
  } finally {
    await browser.close();
  }
});
