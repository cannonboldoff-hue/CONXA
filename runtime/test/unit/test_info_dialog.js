"use strict";
// EZ-44: a product tour card ("Next" and "Got it") covered the page and the run failed with "something was covering the
// button". A window with nothing to fill in and ONE plain way out is closed without asking; anything that looks like a
// choice, a form or work in progress is left alone.
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { dismissInfoDialog, pickInfoDismiss } = require("../../app/dismiss_patterns");

test("which button closes a plain information window", () => {
  assert.strictEqual(pickInfoDismiss(["Next", "Got it"], "Step 1 of 3"), 1);
  assert.strictEqual(pickInfoDismiss(["Close"], "Tip"), 0);
  assert.strictEqual(pickInfoDismiss(["×", "Got it"], "Tip"), 1, "an X beside Got it is the same way out");
  assert.strictEqual(pickInfoDismiss(["Skip tour", "Got it"], "Welcome"), -1, "two named ways out is a choice");
  assert.strictEqual(pickInfoDismiss(["Upgrade", "Not now"], "Go pro"), -1);
  assert.strictEqual(pickInfoDismiss(["Delete", "Close"], "Sure?"), -1);
  assert.strictEqual(pickInfoDismiss(["Close"], "Uploading 2 files 45%"), -1, "work in progress");
  assert.strictEqual(pickInfoDismiss(["Next", "Back"], "Step 2"), -1, "nothing that closes it");
  assert.strictEqual(pickInfoDismiss([], ""), -1);
  // Reviewer cases: agreements, money and a plain Close beside Next / Back are never pressed.
  assert.strictEqual(pickInfoDismiss(["Back", "Next", "×"], "Step 2 of 3"), -1, "a wizard is not closed by its X");
  assert.strictEqual(pickInfoDismiss(["Understood"], "By continuing you agree to our terms"), -1);
  assert.strictEqual(pickInfoDismiss(["Not now", "Close"], "We use cookies to improve things"), -1);
  assert.strictEqual(pickInfoDismiss(["Got it"], "Your payment of Rs 5,00,000 will be debited tomorrow"), -1);
  assert.strictEqual(pickInfoDismiss(["Got it"], "Your invoice will be sent on Friday"), -1);
  assert.strictEqual(pickInfoDismiss(["Next", "Got it"], "Use the list view to find your accounts"), 1);
});

const PAGE = (inner) => `<div id="d" role="dialog" aria-modal="true" style="position:fixed;inset:0;background:#fff">${inner}</div>
  <script>document.addEventListener("click",e=>{const b=e.target.closest("button");if(b&&b.dataset.rm)document.getElementById("d").remove()})</script>`;

test("a tour card with Next and Got it is closed by Got it; a form or a choice is not touched", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(PAGE('<h2>Welcome</h2><button>Next</button><button data-rm="1">Got it</button>'));
    assert.deepStrictEqual(await dismissInfoDialog(page), { label: "Got it" });
    assert.strictEqual(await page.locator("#d").count(), 0);
    await page.setContent(PAGE('<input type="text"><button data-rm="1">Close</button>'));
    assert.strictEqual(await dismissInfoDialog(page), null, "a box to type in is a form");
    await page.setContent(PAGE('<button data-rm="1">Skip tour</button><button data-rm="1">Got it</button>'));
    assert.strictEqual(await dismissInfoDialog(page), null);
    assert.strictEqual(await page.locator("#d").count(), 1);
    await page.setContent(PAGE('<h2>Your plan ends soon</h2><a class="btn" href="#renew">Renew plan</a><button data-rm="1">Maybe later</button>'));
    assert.strictEqual(await dismissInfoDialog(page), null, "a link drawn as a button is a choice");
    assert.strictEqual(await page.locator("#d").count(), 1);
  } finally {
    await browser.close();
  }
});

test("a window holding something typed is not closed, and marks from an earlier look are cleared", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<button id="old" data-conxa-b="0">stale</button>' + PAGE('<h2>Tip</h2><button data-rm="1">Got it</button>'));
    assert.deepStrictEqual(await dismissInfoDialog(page), { label: "Got it" });
    assert.strictEqual(await page.locator("#d").count(), 0, "the dialog's own button was pressed, not the stale mark");
    await page.setContent(PAGE('<textarea>my draft</textarea><button data-rm="1">Got it</button>'));
    assert.strictEqual(await dismissInfoDialog(page), null);
    assert.strictEqual(await page.locator("#d").count(), 1);
  } finally {
    await browser.close();
  }
});

test("the recovery ladder closes the tour card that covers a button, then the button can be pressed", async () => {
  const { layer1Ladder } = require("../../app/cascade");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<button id="b">Go</button>` + PAGE('<h2>Meet your list</h2><button>Next</button><button data-rm="1">Got it</button>'));
    const err = new Error("locator.click: Timeout 2500ms exceeded.\n - <div> intercepts pointer events");
    await layer1Ladder(page, { type: "click", selector: "#b" }, {}, "s", 0, "#b", err);
    assert.strictEqual(await page.locator("#d").count(), 0);
  } finally {
    await browser.close();
  }
});
