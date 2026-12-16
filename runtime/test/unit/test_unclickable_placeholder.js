"use strict";
// EZ-28: Jira's empty description box draws its placeholder as a child of the paragraph with pointer events switched off.
// The recorded click was on the paragraph; the text signal found the placeholder, whose click Playwright refuses ("<p>
// intercepts pointer events"). The step now skips what cannot take a click and uses the paragraph. And the dismiss
// ladder's Escape is never pressed over a dialog holding unsaved typing (it only raises "Your changes won't be saved").
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { resolveStep } = require("../../app/resolution");
const { clickWithWitness } = require("../../app/handlers");
const { layer1Ladder } = require("../../app/cascade");

const WORDS = "Add a description or type / for actions";
const PAGE = `<div id="ed" contenteditable="true"><p><span style="pointer-events:none" aria-hidden="true">${WORDS}</span></p></div>` +
  `<script>window.clicks=0;document.querySelector("#ed p").addEventListener("click",()=>window.clicks++)</script>`;
const step = (type) => ({
  type,
  identity_bundle: {
    signals: [
      { engine: "text_based", selector: `internal:text="${WORDS}"`, durability: 0.85 },
      { engine: "css-id", selector: "#ed > p", durability: 0.45 },
    ],
    fingerprint: { role: "p", tag: "p", inner_text: WORDS },
    frame_chain: [],
  },
});

test("a click is aimed at the paragraph, not at the placeholder that takes no clicks", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(PAGE);
    const loc = await resolveStep(page, step("click"), {});
    assert.strictEqual(await loc.evaluate((el) => el.tagName), "P");
    await clickWithWitness(loc);
    assert.strictEqual(await page.evaluate(() => window.clicks), 1);
    // A step that only reads is not held to this: the placeholder is still a fine thing to read.
    const read = await resolveStep(page, step("extract"), {});
    assert.strictEqual(await read.evaluate((el) => el.tagName), "SPAN");
  } finally {
    await browser.close();
  }
});

test("the dismiss ladder never presses Escape over a dialog holding unsaved typing", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const html = (typed) => `<div role="dialog"><textarea>${typed}</textarea></div><button id="b">Go</button>` +
      `<script>window.esc=0;addEventListener("keydown",e=>{if(e.key==="Escape")window.esc++})</script>`;
    const err = () => new Error("locator.click: Timeout 2500ms exceeded.\n - <div> intercepts pointer events");
    const run = () => layer1Ladder(page, { type: "click", selector: "#b" }, {}, "s", 0, "#b", err());
    await page.setContent(html("a draft"));
    await run();
    assert.strictEqual(await page.evaluate(() => window.esc), 0, "unsaved typing: no Escape");
    await page.setContent(html(""));
    await run();
    assert.strictEqual(await page.evaluate(() => window.esc), 1, "nothing typed: the old remedy stands");
  } finally {
    await browser.close();
  }
});
