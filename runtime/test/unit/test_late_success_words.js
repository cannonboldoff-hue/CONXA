"use strict";
// Pilot: 4 of 76 Salesforce leads were saved and reported "did not finish". The app sends its background calls and the
// save to one address, so the save looked like background traffic, the completion wait ended after half a second, and
// "Lead was created" came later. The run keeps looking for the recorded words before it stops.
process.env.CONXA_PAGE_LOAD_TIMEOUT_MS = process.env.CONXA_SETTLE_TIMEOUT_MS = "5000"; // their timers keep a finished test process open
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");

// Save posts to the address the page's own background call used, moves to the record, and says `text` after `afterMs`.
const html = (text, afterMs, also = "") => `<div role=status id=t></div><button onclick="saves++;fetch('/aura',{method:'POST'}).then(()=>{
  history.pushState({},'','/r/1/view');setTimeout(()=>{t.textContent='${text}'},${afterMs});${also}})">Save</button><button onclick="fetch('/aura',{method:'POST'})">Name</button><script>saves=0</script>`;
const click = (name) => ({ type: "click", selector: `button:text("${name}")`,
  identity_bundle: { signals: [{ engine: "role", selector: `role=button[name="${name}"]`, durability: 0.9 }], fingerprint: { role: "button", inner_text: name } } });
const words = (over = {}) => ({ id: "c2", rung: "completed", witness: "renderer", role: "support", probe: { type: "new_text", words: ["lead", "was", "created"] }, ...over });
const save = (check) => ({ ...click("Save"), destructive: true, validation: {
  assertions: [{ type: "url_changed", target: "", expected: "", timeout_ms: 5000, required: true }],
  effect: { kind: "long_job", required_rung: "completed", checks: [
    { id: "c1", rung: "completed", witness: "transport", role: "support", probe: { type: "request_chain" } }, check,
    { id: "c3", rung: "completed", witness: "renderer", role: "veto", probe: { type: "failure_signal" } }] } } });

let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(() => browser.close());

async function run(text, afterMs, { check = words(), also, then = [], ...opts } = {}) {
  const server = http.createServer((q, s) => {
    if (q.method === "POST") return setTimeout(() => s.end("{}"), q.url === "/slow" ? 6000 : 100);
    s.setHeader("content-type", "text/html"); s.end(html(text, afterMs, also));
  });
  await new Promise((r) => server.listen(0, r));
  const page = await browser.newPage();
  const started = Date.now();
  let error = null;
  try {
    await runPlan(page, [{ type: "navigate", url: `http://127.0.0.1:${server.address().port}/new` }, click("Name"), save(check), ...then], {}, 0,
      "late-words", { downloadQueue: [], dialogQueue: [], ...opts }).catch((e) => { error = e; });
    return { error, saves: await page.evaluate("saves"), ms: Date.now() - started };
  } finally { await page.close(); server.closeAllConnections(); server.close(); }
}

test("a success message that comes seconds after the save proves it", { concurrency: true }, async (t) => {
  await Promise.all([
    t.test("in a status message", async () => {
      const r = await run("Lead was created", 3000);
      assert.strictEqual(r.error && r.error.message, null);
      assert.strictEqual(r.saves, 1);
    }),
    t.test("in words the person typed", async () => {
      const r = await run("Lead was created", 5000, { check: words({ source: "typed" }) });
      assert.strictEqual(r.error && r.error.message, null);
    }),
    t.test("never shown: still couldn't confirm, and never pressed again", async () => {
      const r = await run("", 0);
      assert.ok(r.error && r.error.couldntConfirm, "it must not pass");
      assert.strictEqual(r.saves, 1);
    }),
    // The page's own later request is not the save's: slow it is "still working", quick it is "accepted".
    ...["/slow", "/quick"].map((url) => t.test(`another request the page sends meanwhile proves nothing (${url})`, async () => {
      const r = await run("", 0, { also: `setTimeout(()=>fetch('${url}',{method:'POST'}),2500)`, then: [click("Name")] });
      assert.ok(r.error && r.error.couldntConfirm, "the run must not go on past the save");
      assert.strictEqual(r.saves, 1);
    })),
    t.test("an error shown meanwhile ends the wait as a failure", async () => {
      const r = await run("Error: the lead could not be saved", 2000);
      assert.ok(r.error && !r.error.couldntConfirm, "a failure, not a doubt");
      assert.ok(r.ms < 9000, `it waited ${r.ms} ms`);
    }),
    t.test("Stop ends the wait", async () => {
      const at = Date.now() + 8000;
      const r = await run("", 0, { cancelCheck: () => Date.now() > at });
      assert.ok(r.error && r.error.cancelled, r.error && r.error.message);
      assert.ok(r.ms < 11000, `it waited ${r.ms} ms`);
    }),
  ]);
});
