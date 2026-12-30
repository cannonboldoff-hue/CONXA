"use strict";
// MD-24: a page that adds elements between the look and the read must not move the step onto another element.
// MD-27: the first step after opening a page waits for an element that a loading screen has not drawn yet.
// Real headless Chromium: Playwright's late-bound locators are what is being tested.

const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { resolveStep, entityRoots } = require("../../app/resolution");
const { withLocator, PRIMARY } = require("../../app/page/locators");
const { extractDescriptor } = require("../../app/page_scripts");
const { runPlan } = require("../../app/run");
const { plainCause } = require("../../app/errors");

const bundle = (tag) => ({ signals: [{ engine: "css", selector: tag }], fingerprint: { tag }, frame_chain: [] });
const prepend = (page, selector, html) => page.evaluate(([s, h]) => document.querySelector(s).insertAdjacentHTML("afterbegin", h), [selector, html]);

async function withPage(fn) {
  const browser = await chromium.launch({ headless: true });
  try { await fn(await browser.newPage()); } finally { await browser.close(); }
}

test("MD-24: a read found by its caption stays on its element when the page adds others", () => withPage(async (page) => {
  await page.setContent(`<main><div><strong>649</strong> stars</div></main>`);
  const loc = await resolveStep(page, { type: "extract", extract: { caption: "stars" }, identity_bundle: bundle("strong") }, {});
  await prepend(page, "main", `<p><strong>1</strong> fork</p>`);
  assert.strictEqual(await loc.innerText(), "649");
}));

test("MD-24: a bound row stays the same row when rows are added above it, and the mark is no part of its identity", () => withPage(async (page) => {
  await page.setContent(`<table><tbody><tr><td>Carol</td><td>c@x</td></tr></tbody></table>`);
  const before = await page.locator("tbody > tr").evaluate(extractDescriptor);
  const [row] = await entityRoots([page], { entity_binding: { container_selector: "tbody > tr", identifier: "Carol" } }, {});
  await prepend(page, "tbody", `<tr><td>Bob</td><td>b@x</td></tr>`);
  assert.strictEqual(await row.locator("td").nth(1).innerText(), "c@x");
  const marks = await row.evaluate((el) => el.getAttributeNames().filter((n) => n.startsWith("data-conxa-pin-")));
  assert.strictEqual(marks.length, 1);
  assert.strictEqual((await row.evaluate(extractDescriptor))._hashPayload, before._hashPayload);
}));

test("MD-24: the newest-file link stays the same link when another is added above it", () => withPage(async (page) => {
  await page.setContent(`<main><a href="#">report-v2.pdf</a></main>`);
  const loc = await resolveStep(page, { type: "click", name_pattern: "report-v\\d+\\.pdf", identity_bundle: bundle("a") }, {});
  await prepend(page, "main", `<a href="#">report-v3.pdf</a>`);
  assert.strictEqual(await loc.first().innerText(), "report-v2.pdf");
}));

test("MD-24: a second match arriving between the count and the mark is a miss, never the first one now", () => withPage(async (page) => {
  await page.setContent(`<main><a href="#">report-v2.pdf</a></main>`);
  const byRole = page.getByRole.bind(page);
  page.getByRole = (role, opts) => {
    const found = byRole(role, opts);
    const count = found.count.bind(found);
    found.count = async () => {
      const n = await count();
      if (n === 1) await prepend(page, "main", `<a href="#">report-v3.pdf</a>`);
      return n;
    };
    return found;
  };
  await assert.rejects(resolveStep(page, { type: "click", name_pattern: "report-v\\d+\\.pdf", identity_bundle: bundle("a") }, {}),
    (e) => e.resolveMiss === true);
}));

const readStars = { type: "extract", extract: { caption: "stars", expect: "number" }, identity_bundle: bundle("strong") };

test("MD-24: a copied or redrawn element is not acted on", () => withPage(async (page) => {
  const redraw = "el.textContent = '12'; el.nextSibling.textContent = ' forks'"; // still a number, another value
  for (const change of ["el.after(el.cloneNode(true))", redraw]) {
    await page.setContent(`<div><strong>649</strong> stars</div>`);
    const step = { ...readStars };
    await resolveStep(page, step, {});
    assert.strictEqual(await step._still_there(), true);
    await page.locator("strong").evaluate((el, code) => new Function("el", code)(el), change);
    assert.strictEqual(await step._still_there(), false, change);
  }
  // through the action path: the page redraws the element the moment it is marked
  await page.setContent(`<div><strong>649</strong> stars</div>`);
  await page.evaluate((code) => new MutationObserver((list, obs) => {
    obs.disconnect();
    new Function("el", code)(list[0].target);
  }).observe(document.body, { subtree: true, attributes: true }), redraw);
  let acted = 0;
  await assert.rejects(withLocator(page, { ...readStars }, {}, PRIMARY, 300, async () => { acted++; }));
  assert.strictEqual(acted, 0);
}));

test("MD-25: words where a number was recorded are a miss that is looked at again", () => withPage(async (page) => {
  await page.setContent(`<div><strong>Loading</strong> stars</div>`);
  await assert.rejects(resolveStep(page, { ...readStars }, {}), (e) => e.resolveMiss === true);
  await page.evaluate(() => setTimeout(() => { document.querySelector("strong").textContent = "649"; }, 500));
  let read = "";
  await withLocator(page, { ...readStars }, {}, PRIMARY, 0, async (l) => { read = await l.first().innerText(); });
  assert.strictEqual(read, "649");
}));

const lastName = { type: "focus", identity_bundle: { signals: [{ engine: "attr", selector: 'input[name="lastName"]' }], fingerprint: { tag: "input", name: "lastName" }, frame_chain: [] } };
const slow = (ms, html) => `<div>Loading</div><script>setTimeout(() => { document.body.innerHTML = '${html}'; }, ${ms});</script>`;

test("MD-27: the first step after opening a page waits for a slow app, a frame marker in between or not", () => withPage(async (page) => {
  await page.route("http://app.test/**", (r) => r.fulfill({ contentType: "text/html", body: slow(5000, '<input name="lastName">') }));
  for (const between of [[], [{ type: "frame_enter" }]]) {
    await page.goto("about:blank");
    const passed = [];
    const tracker = { emit: (code, data) => { if (code === "tier_ok") passed.push([data.si, data.tier]); } };
    await runPlan(page, [{ type: "navigate", url: "http://app.test/new" }, ...between, { ...lastName }], {}, 0, "slug-md27", { tracker });
    assert.strictEqual(await page.evaluate(() => document.activeElement.name), "lastName");
    // at the first look, not rescued later by the settle retry or recovery
    assert.deepStrictEqual(passed.at(-1), [between.length + 1, "tier1_compiled"]);
  }
}));

test("MD-27: a longer wait never does a destructive click a second time", () => withPage(async (page) => {
  await page.setContent(`<div>Loading</div>`);
  await page.evaluate(() => setTimeout(() => { document.body.innerHTML = '<button name="send">Send</button>'; }, 1000));
  const send = { type: "click", destructive: true, _after_navigate: true,
    identity_bundle: { signals: [{ engine: "attr", selector: 'button[name="send"]' }], fingerprint: { tag: "button", name: "send", inner_text: "Send" }, frame_chain: [] } };
  let dispatched = 0;
  await assert.rejects(withLocator(page, send, {}, PRIMARY, 0, async () => {
    dispatched++;
    throw new Error("locator.click: Timeout 100ms exceeded.");
  }));
  assert.strictEqual(dispatched, 1);
}));

const sendButton = { type: "click", destructive: true, identity_bundle: { signals: [{ engine: "attr", selector: 'button[name="send"]' }], fingerprint: { tag: "button", name: "send", inner_text: "Send" }, frame_chain: [] } };

test("MD-27: once a click was sent, a later clean miss earns no longer wait", () => withPage(async (page) => {
  await page.setContent(`<button name="send">Send</button>`);
  let dispatched = 0;
  await assert.rejects(withLocator(page, { ...sendButton, _after_navigate: true }, {}, PRIMARY, 0, async () => {
    if (++dispatched > 1) return;
    await page.evaluate(() => {
      const html = document.body.innerHTML;
      document.body.innerHTML = "Sending";
      setTimeout(() => { document.body.innerHTML = html; }, 4000);
    });
    throw new Error("locator.click: Timeout 100ms exceeded.");
  }));
  assert.strictEqual(dispatched, 1);
}));

test("MD-27: the first step after opening a page waits for a frame that loads late", () => withPage(async (page) => {
  await page.setContent(`<div>Loading</div>`);
  await page.evaluate(() => setTimeout(() => { document.body.innerHTML = `<iframe id="f" srcdoc="<input name='lastName'>"></iframe>`; }, 4000));
  const step = { ...lastName, _after_navigate: true, identity_bundle: { ...lastName.identity_bundle, frame_chain: [{ signals: [{ selector: "iframe#f" }] }] } };
  await withLocator(page, step, {}, PRIMARY, 0, async (l) => l.focus());
}));

test("MD-25: a run stopped over words where a number was says so", () => withPage(async (page) => {
  await page.route("http://app.test/**", (r) => r.fulfill({ contentType: "text/html", body: `<div><strong>Details</strong> stars</div>` }));
  const read = { ...readStars, output_name: "stars", extract: { source: "text", caption: "stars", expect: "number" } };
  const err = await runPlan(page, [{ type: "navigate", url: "http://app.test/x" }, read], {}, 0, "slug-md25", { tracker: { emit: () => {} } })
    .then(() => assert.fail("read the words"), (e) => e);
  assert.match(plainCause(err).summary, /was not a number/);
}));
