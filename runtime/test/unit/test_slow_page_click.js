"use strict";
// PG-04: a click on a link or a Send button whose page takes longer than the click's own 2.5 s limit is a click that was
// made. It is waited for, never made twice, and still fails when the page never comes or the click went elsewhere.
process.env.CONXA_PAGE_LOAD_TIMEOUT_MS = "7000";
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");
const { clickWithWitness } = require("../../app/handlers");

const SLOW = 3500;
const click = (role, name, over = {}) => ({
  type: "click",
  identity_bundle: { signals: [{ engine: "role", selector: `internal:role=${role}[name="${name}"]`, durability: 0.9 }], fingerprint: { role, tag: role === "link" ? "a" : "button", inner_text: name }, frame_chain: [], shadow_path: [] },
  ...over,
});

let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(async () => { await browser.close(); });

// Runs `steps` on a page holding `start`; `answer(req, res)` serves every other address. Returns what happened.
async function go(start, answer, steps) {
  const hits = [];
  const server = http.createServer((q, r) => {
    if (q.url === "/favicon.ico") { r.end(); return; }
    if (q.url === "/") { r.writeHead(200, { "content-type": "text/html" }); r.end(start); return; }
    hits.push(`${q.method} ${q.url}`);
    answer(q, r);
  });
  await new Promise((done) => { server.listen(0, "127.0.0.1", done); });
  const context = await browser.newContext();
  const page = await context.newPage();
  const url = `http://127.0.0.1:${server.address().port}/`;
  const error = await runPlan(page, [{ type: "navigate", url }, ...steps], {}, 0, "slow", { context, downloadQueue: [], dialogQueue: [], scheduled: true })
    .then(() => null, (e) => e);
  const text = await page.innerText("body").catch(() => "");
  await context.close();
  server.closeAllConnections();
  server.close();
  return { hits, error, text };
}
const page = (r, html) => { r.writeHead(200, { "content-type": "text/html" }); r.end(html); };
const later = (fn) => setTimeout(fn, SLOW);

test("a link to a slow page is waited for, clicked once, and the next step runs on the new page", async () => {
  const out = await go("<a href='/a'>Open</a>", (q, r) => (q.url === "/a" ? later(() => page(r, "<a href='/b'>Open</a>")) : page(r, "second")), [click("link", "Open"), click("link", "Open")]);
  assert.ifError(out.error);
  assert.deepStrictEqual(out.hits, ["GET /a", "GET /b"]);
  assert.match(out.text, /second/);
});

test("a slow Send that cannot be undone is sent once", async () => {
  const out = await go("<form method=post action='/send'><button>Send</button></form>", (q, r) => later(() => page(r, "Sent")), [click("button", "Send", { destructive: true })]);
  assert.ifError(out.error);
  assert.deepStrictEqual(out.hits, ["POST /send"]);
});

// The click alone, without the run around it.
async function press(answer) {
  const hits = [];
  const server = http.createServer((q, r) => {
    if (q.url === "/a") { hits.push(q.url); answer(r); } else page(r, "<a href='/a'>Open</a>");
  });
  await new Promise((done) => { server.listen(0, "127.0.0.1", done); });
  const p = await browser.newPage();
  await p.goto(`http://127.0.0.1:${server.address().port}/`);
  const error = await clickWithWitness(p.getByRole("link")).then(() => null, (e) => e);
  await p.close();
  server.closeAllConnections();
  server.close();
  return { hits, error };
}

test("a page that never answers still fails, after one click", async () => {
  const out = await press(() => {});
  assert.match(String(out.error), /Timeout/);
  assert.deepStrictEqual(out.hits, ["/a"]);
});

test("a slow answer that opens no page, or a dropped connection, ends the wait: the click was made", async () => {
  for (const answer of [(r) => later(() => { r.writeHead(204); r.end(); }), (r) => later(() => r.destroy()),
    (r) => later(() => { r.writeHead(200, { "content-disposition": "attachment; filename=a.csv" }); r.end("x"); })]) {
    const out = await press(answer);
    assert.ifError(out.error);
    assert.strictEqual(out.hits[0], "/a");
  }
});

test("a slow error page is still reported as the site's fault", async () => {
  const out = await go("<a href='/a'>Open</a>", (q, r) => later(() => { r.writeHead(500, { "content-type": "text/html" }); r.end("broken"); }), [click("link", "Open"), click("link", "Next")]);
  assert.ok(out.error);
  assert.deepStrictEqual(out.hits, ["GET /a"]);
});

test("a click that landed on something else fails, however slowly that thing answers", async () => {
  // The banner jumps in front as the mouse goes down, after every check that the button is free.
  const start = `<button id=b style="position:absolute;top:50px;left:50px;width:200px;height:60px">Go</button>
    <div id=x style="position:absolute;top:50px;left:50px;width:200px;height:60px;display:none" onclick="location.href='/ad'">Advert</div>
    <script>b.addEventListener("pointermove",()=>{x.style.display="block"})</script>`;
  const out = await go(start, (q, r) => later(() => page(r, "advert")), [click("button", "Go")]);
  assert.ok(out.error);
  assert.ok(out.hits.length <= 1, `clicked again: ${out.hits}`);
});
