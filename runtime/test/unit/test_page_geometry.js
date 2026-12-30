"use strict";
// page_geometry.js: the one screenshot path (raw CDP, never a clip) and the per-step size check.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");

// host_browser needs Playwright from the host exe; stub it so the repair call can be observed.
const hostCalls = [];
let hostReply = () => ({ ok: true });
let hostCaptureReply = async () => Buffer.from("host-still");
const hostCaptures = [];
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "../host_browser") return { ensureGeometry: async (a) => { hostCalls.push(a); return hostReply(); }, capture: async (p, o) => { hostCaptures.push(o); return hostCaptureReply(); } };
  return realLoad.call(this, request, ...rest);
};
const { RUN_VIEWPORT, MIN_H, MAX_H, runViewport, capture, checkGeometry } = require("../../app/page/page_geometry");

function cdpPage({ send } = {}) {
  const sent = [];
  const cdp = { send: async (method, params) => { sent.push({ method, params }); return send ? send(method, params) : { data: Buffer.from("img").toString("base64") }; } };
  const page = { sent, context: () => ({ newCDPSession: async () => cdp }), screenshot: async () => { throw new Error("page.screenshot must never be used"); } };
  return page;
}

test("capture sends Page.captureScreenshot with no clip and returns the bytes", async () => {
  const page = cdpPage();
  const buf = await capture(page, { type: "jpeg", quality: 70 });
  assert.strictEqual(buf.toString(), "img");
  assert.strictEqual(page.sent.length, 1);
  assert.strictEqual(page.sent[0].method, "Page.captureScreenshot");
  assert.deepStrictEqual(page.sent[0].params, { format: "jpeg", quality: 70 });
  assert.ok(!("clip" in page.sent[0].params));
});

test("capture returns null on an error and on a timeout, never throws, and never falls back to page.screenshot", async () => {
  assert.strictEqual(await capture(cdpPage({ send: async () => { throw new Error("boom"); } })), null);
  assert.strictEqual(await capture(cdpPage({ send: () => new Promise(() => {}) }), { timeout: 20 }), null);
});

test("capture falls back to page.screenshot only for a page without CDP (a test fake)", async () => {
  const buf = Buffer.from("fake");
  assert.strictEqual(await capture({ screenshot: async () => buf }, { type: "png" }), buf);
});

const sizedPage = (...sizes) => {
  let n = 0;
  return { evaluate: async () => sizes[Math.min(n++, sizes.length - 1)] };
};
const HOST = { hostOwned: true, hostRunId: "r1" };

test("checkGeometry: right size asks nothing of the host", async () => {
  hostCalls.length = 0;
  assert.deepStrictEqual(await checkGeometry(sizedPage([RUN_VIEWPORT.width, RUN_VIEWPORT.height, 1]), HOST), { ok: true });
  assert.strictEqual(hostCalls.length, 0);
});

test("checkGeometry: the width is the contract, the height follows the pane", async () => {
  hostCalls.length = 0;
  for (const h of [MIN_H, 720, 900, 1113, MAX_H]) {
    assert.deepStrictEqual(await checkGeometry(sizedPage([1280, h, 1]), HOST), { ok: true }, `height ${h}`);
  }
  assert.strictEqual(hostCalls.length, 0, "a page at any pane height is not repaired");
  const r = await checkGeometry(sizedPage([1100, 900, 1]), HOST); // wrong width: still repaired, still caught
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(hostCalls, [{ runId: "r1" }]);
  assert.strictEqual((await checkGeometry(sizedPage([1280, 300, 1]), HOST)).ok, false, "a sliver is not a page");
});

test("runViewport: the contract width and the recorded height, kept to what a panel can show", () => {
  assert.deepStrictEqual(runViewport(1113), { width: 1280, height: 1113 });
  assert.deepStrictEqual(runViewport(100), { width: 1280, height: MIN_H });
  assert.deepStrictEqual(runViewport(5000), { width: 1280, height: MAX_H });
  for (const none of [undefined, null, 0, -5, "x", NaN]) assert.deepStrictEqual(runViewport(none), RUN_VIEWPORT, String(none));
});

test("checkGeometry: a page at the wrong width is repaired by the host and measured again", async () => {
  hostCalls.length = 0;
  const r = await checkGeometry(sizedPage([1024, 576, 1.25], [1280, 720, 1]), HOST);
  assert.deepStrictEqual(r, { ok: true });
  assert.deepStrictEqual(hostCalls, [{ runId: "r1" }]);
});

test("checkGeometry: a repair that does not hold is not ok", async () => {
  const r = await checkGeometry(sizedPage([1100, 720, 1.25]), HOST);
  assert.strictEqual(r.ok, false);
  assert.ok(!r.unsupported);
});

test("checkGeometry: a host that cannot answer the repair op is unsupported, not a failure to guess at", async () => {
  hostReply = () => { throw new Error("HTTP 500"); };
  const r = await checkGeometry(sizedPage([1024, 576, 1.25]), HOST);
  hostReply = () => ({ ok: true });
  assert.deepStrictEqual({ ok: r.ok, unsupported: r.unsupported }, { ok: false, unsupported: true });
});

test("checkGeometry: any DPR is fine at the right width (a zoomed pane reads screen DPR x zoom)", async () => {
  hostCalls.length = 0;
  assert.deepStrictEqual(await checkGeometry(sizedPage([1280, 720, 1.25]), HOST), { ok: true });
  assert.strictEqual(hostCalls.length, 0);
});

test("checkGeometry: a page that cannot be measured, or has no host owner, passes", async () => {
  assert.deepStrictEqual(await checkGeometry(sizedPage(null), HOST), { ok: true });
  assert.deepStrictEqual(await checkGeometry(sizedPage([800, 600, 2]), { hostOwned: false }), { ok: true });
});

// A page whose reported size is fine but whose input lands where `map` says it does.
const mousePage = (map, size = [1280, 720, 1]) => ({
  evaluate: async (fn) => (fn && fn.name === "firstMouseMove" ? new Promise((r) => setTimeout(() => r(page.__moved), 5)) : size),
  mouse: { move: async (x, y) => { page.__moved = map(x, y); } },
});
let page;

test("checkGeometry: a shrunk pane (DPR below 1) is right when input lands where it is aimed", async () => {
  hostCalls.length = 0;
  page = mousePage((x, y) => [x, y], [1280, 720, 0.72]);
  assert.deepStrictEqual(await checkGeometry(page, HOST), { ok: true });
  assert.strictEqual(hostCalls.length, 0);
});

test("checkGeometry: right size but input lands at 1/scale is repaired, and fails when the repair does not hold", async () => {
  hostCalls.length = 0;
  page = mousePage((x, y) => [x * 1.39, y * 1.39]);
  const r = await checkGeometry(page, HOST);
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(hostCalls, [{ runId: "r1" }]);
  hostCalls.length = 0;
  let fixed = false;
  hostReply = () => { fixed = true; return { ok: true }; };
  page = mousePage((x, y) => (fixed ? [x, y] : [x * 1.39, y * 1.39]));
  assert.deepStrictEqual(await checkGeometry(page, HOST), { ok: true });
  assert.strictEqual(hostCalls.length, 1);
  hostReply = () => ({ ok: true });
});

// A host panel's page is only drawn while its view is shown, so the runtime's own CDP screenshot never
// answers on a hidden tab or a minimized window. The host takes the still then, and nothing waits 30 s.
test("capture on a host-owned page asks the host for the still when its own screenshot does not answer", async () => {
  process.env.CONXA_HOST_BROWSER_CDP = "http://127.0.0.1:1";
  try {
    hostCaptures.length = 0;
    const hung = cdpPage({ send: () => new Promise(() => {}) });
    const t0 = Date.now();
    const buf = await capture(hung, { type: "jpeg", quality: 70, timeout: 40 });
    assert.strictEqual(buf.toString(), "host-still");
    assert.deepStrictEqual(hostCaptures, [{ type: "jpeg", quality: 70 }]);
    assert.ok(Date.now() - t0 < 1000, "the CDP turn is capped by the caller's timeout, not the 30 s default");
    hostCaptures.length = 0;
    assert.strictEqual((await capture(cdpPage())).toString(), "img", "a page that answers never involves the host");
    assert.strictEqual(hostCaptures.length, 0);
    hostCaptureReply = async () => { throw new Error("HTTP 500 unknown op"); };
    assert.strictEqual(await capture(cdpPage({ send: async () => { throw new Error("boom"); } })), null, "an older host: still null, never a throw");
  } finally {
    hostCaptureReply = async () => Buffer.from("host-still");
    delete process.env.CONXA_HOST_BROWSER_CDP;
  }
});

test("capture with no host never calls the host", async () => {
  delete process.env.CONXA_HOST_BROWSER_CDP;
  hostCaptures.length = 0;
  assert.strictEqual(await capture(cdpPage({ send: async () => { throw new Error("boom"); } })), null);
  assert.strictEqual(hostCaptures.length, 0);
});
