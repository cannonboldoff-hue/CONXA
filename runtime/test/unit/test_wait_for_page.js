"use strict";
// EZ-32: a click made while the page is still answering the last step is ignored. Before a step that cannot be done
// twice the run gives that page's own recent requests a short time to be answered, and a missed address change is not
// waited out twice.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.CONXA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-waitpage-"));
process.env.CONXA_DIR = process.env.CONXA_DATA_DIR;
process.env.CONXA_PAGE_LOAD_TIMEOUT_MS = "1200";
process.env.CONXA_RECHECK_CAP_MS = "100";

const test = require("node:test");
const assert = require("node:assert");

const pageStatus = require("../../app/page/page_status");
const { waitForPageToAnswer, verifyStep } = require("../../app/run");

function fakePage(url = "https://github.com/new") {
  const handlers = {};
  const page = { url: () => url, on: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); } };
  pageStatus.attach(page);
  const fire = (ev, x) => (handlers[ev] || []).forEach((fn) => fn(x));
  return { page, fire };
}
const req = (url, type = "fetch") => ({ url: () => url, method: () => "POST", resourceType: () => type, isNavigationRequest: () => false });
const answer = (request) => ({ status: () => 200, request: () => request, frame: () => "other" });
const CLICK = { type: "click" };
const ctx = { slug: "ez32", cancelCheck: null };

test("pendingRequests counts only the page's own host, recent and unanswered", () => {
  const { page, fire } = fakePage();
  const mine = req("https://github.com/repositories/check-name");
  fire("request", mine);
  fire("request", req("https://collector.github.com/github/collect"));   // another host: a tracker
  fire("request", req("https://github.com/logo.png", "image"));          // not a data request
  assert.strictEqual(pageStatus.pendingRequests(page, 0), 1);
  assert.strictEqual(pageStatus.pendingRequests(page, Date.now() + 1000), 0, "started before the window");
  fire("response", answer(mine));
  assert.strictEqual(pageStatus.pendingRequests(page, 0), 0);
});

test("a step that cannot be done twice waits until the page has answered, then goes on", async () => {
  const { page, fire } = fakePage();
  const mine = req("https://github.com/repositories/check-name");
  fire("request", mine);
  setTimeout(() => fire("response", answer(mine)), 400);
  const t0 = Date.now();
  await waitForPageToAnswer(ctx, page, CLICK, 6);
  const took = Date.now() - t0;
  assert.ok(took >= 350 && took < 2000, `waited for the answer, not longer (${took} ms)`);
});

test("a step that can be done twice, or a page with nothing pending, does not wait", async () => {
  const { page, fire } = fakePage();
  fire("request", req("https://github.com/repositories/check-name"));
  let t0 = Date.now();
  await waitForPageToAnswer(ctx, page, { type: "type" }, 2);
  assert.ok(Date.now() - t0 < 150);
  const quiet = fakePage();
  t0 = Date.now();
  await waitForPageToAnswer(ctx, quiet.page, CLICK, 2);
  assert.ok(Date.now() - t0 < 150);
});

test("a request that is never answered holds the step only for the wait limit", { timeout: 20000 }, async () => {
  const { page, fire } = fakePage();
  fire("request", req("https://github.com/stuck"));
  const t0 = Date.now();
  await waitForPageToAnswer(ctx, page, CLICK, 2);
  const took = Date.now() - t0;
  assert.ok(took >= 9500 && took < 12000, `${took} ms`);
});

test("a required address change that never came is not waited out twice", { timeout: 10000 }, async () => {
  const page = { url: () => "https://github.com/new", locator: () => ({ first: () => ({ waitFor: async () => { throw new Error("n"); } }), count: async () => 0 }) };
  const step = { type: "click", validation: { assertions: [
    { type: "url_changed", target: "https://github.com/new", required: true },
    { type: "url_pattern", target: "^https://github\\.com/[^/?#]+/[^/?#]+", required: true },
  ] } };
  const t0 = Date.now();
  const r = await verifyStep(page, step, {}, { url: "https://github.com/new" });
  const took = Date.now() - t0;
  assert.strictEqual(r.pass, false);
  assert.strictEqual(r.results.length, 2);
  assert.ok(took >= 1100 && took < 2000, `one page-load wait plus a short look, not two (${took} ms)`);
});
