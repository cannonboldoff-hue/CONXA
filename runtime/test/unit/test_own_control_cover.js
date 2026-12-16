"use strict";
// EZ-40: Jira's dropdown draws its grey "Please select" text under the box that takes the typing. The recorded click is on
// the text; Playwright refuses it ("<div> intercepts pointer events") although a person's click there opens the dropdown.
// A layer of the element's own small control is pressed where a person would; any other cover still fails.
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { clickWithWitness } = require("../../app/handlers");

const SELECT = `<div id="ctl"><div id="vc" style="position:relative;width:300px;height:40px">
  <div id="ph" style="position:absolute;left:0;top:0">Please select</div>
  <div id="ic" style="position:absolute;left:0;top:0;width:300px;height:40px"></div></div></div>
  <script>window.n=0;document.querySelector("#ctl").addEventListener("click",()=>window.n++)</script>`;
const BANNER = `<div id="row"><button id="b" style="position:absolute;left:10px;top:10px;width:80px;height:30px">Buy</button></div>
  <div id="ban" style="position:fixed;left:0;top:0;width:400px;height:200px">Accept all</div>
  <script>window.n=0;document.querySelector("#b").addEventListener("click",()=>window.n++)</script>`;

async function open(html) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setContent(html);
  return { browser, page };
}

test("a click on text covered by a layer of the same control reaches the control", async () => {
  const { browser, page } = await open(SELECT);
  try {
    await clickWithWitness(page.locator("#ph"));
    assert.strictEqual(await page.evaluate(() => window.n), 1);
  } finally { await browser.close(); }
});

test("a banner in front of a button is still refused and the button is not pressed", async () => {
  const { browser, page } = await open(BANNER);
  try {
    await assert.rejects(() => clickWithWitness(page.locator("#b")), /intercepts pointer events/);
    assert.strictEqual(await page.evaluate(() => window.n), 0);
  } finally { await browser.close(); }
});

// Reviewer cases: a pressable thing covered by anything is never pressed through.
const refused = {
  "a sibling button over the button": `<div id="g"><button id="a" style="position:absolute;left:10px;top:10px;width:100px;height:30px">Save draft</button><button id="b" style="position:absolute;left:10px;top:10px;width:100px;height:30px">Delete all</button></div><script>window.n=0;a.onclick=()=>window.n+=1;b.onclick=()=>window.n+=100</script>`,
  "a busy overlay over a button": `<div id="panel" style="position:relative"><div><button id="a" style="width:100px;height:30px">Submit</button></div><div id="ov" style="position:absolute;left:0;top:0;right:0;bottom:0;background:#fff8">busy</div></div><script>window.n=0;a.onclick=()=>window.n+=1</script>`,
  "a tooltip wrapper over a disabled button": `<div id="w" style="position:relative;display:inline-block"><button id="a" disabled style="width:100px;height:30px">Pay</button><span id="tip" style="position:absolute;left:0;top:0;right:0;bottom:0"></span></div><script>window.n=0;a.onclick=()=>window.n+=1</script>`,
  "a busy layer over plain text": `<div id="g" style="position:relative"><div id="ph" style="position:absolute;left:0;top:0">Please select</div><div aria-busy="true" style="position:absolute;left:0;top:0;width:300px;height:40px"></div></div><script>window.n=0;g.onclick=()=>window.n++</script>`,
  "a menu item (pressable) over plain text": `<div id="g" style="position:relative"><div id="ph" style="position:absolute;left:0;top:0">Please select</div><div role="menuitem" style="position:absolute;left:0;top:0;width:300px;height:40px">Remove</div></div><script>window.n=0;g.onclick=()=>window.n++</script>`,
};
for (const [name, html] of Object.entries(refused)) {
  test(`${name} is refused and nothing is pressed`, async () => {
    const { browser, page } = await open(html);
    try {
      await assert.rejects(() => clickWithWitness(page.locator(html.includes('id="ph"') ? "#ph" : "#a")), /intercepts pointer events|not enabled/);
      assert.strictEqual(await page.evaluate(() => window.n), 0);
    } finally { await browser.close(); }
  });
}

test("a stale cover from an earlier look never widens a later click's witness", async () => {
  const { browser, page } = await open(SELECT + `<button id="x">Other</button>`);
  try {
    const ps = require("../../app/page_scripts");
    assert.strictEqual(await page.locator("#ph").evaluate(ps.coveredByOwnControl), true);
    assert.strictEqual(await page.locator("#x").evaluate(ps.armClickWitness), true);
    assert.strictEqual(await page.evaluate(() => window.__conxaClick.group), null);
  } finally { await browser.close(); }
});
