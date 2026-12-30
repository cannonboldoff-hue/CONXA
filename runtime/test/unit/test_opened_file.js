"use strict";
// PG-01: words the person typed under "How can we tell it worked?" are looked for in the tab the click opens.
// PG-02: a file the click opened in a tab is saved from that tab. Real headless Chromium and a real site.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const http = require("http");
process.env.CONXA_DOWNLOAD_WAIT_MS = "4000";
process.env.CONXA_TAB_OPEN_TIMEOUT_MS = "3000";
const { chromium } = require("playwright");
const { runPlan, executeStep } = require("../../app/run");
const { createTabRegistry, freshTabs, tabsNow } = require("../../app/page/tabs");
const { createActionGuard, guardDecision } = require("../../app/recovery/cascade");

const REPORT = "Scheme Code;NAV\r\n119551;10.5\r\n";
const VALUE = JSON.stringify({ url: "http://x/NAVAll.txt", suggested_filename: "NAVAll.txt", opened_in_tab: true });
const TAB0 = { id: "tab_0", index: 0, opened_by: "initial" };
const TAB = { id: "tab_1", index: 1, opened_by: "site", opener_tab: "tab_0" };
const named = (role, name) => ({ signals: [{ engine: "role", selector: `internal:role=${role}[name="${name}"]`, durability: 0.9 }],
  fingerprint: { role, tag: role === "link" ? "a" : role, inner_text: name }, frame_chain: [], shadow_path: [] });

const click = (words = "", role = "link") => ({ type: "click", identity_bundle: named(role, "Complete NAV Report"), tab: TAB0,
  validation: { assertions: words ? [{ type: "text_present", target: words, required: true, goal: false, timeout_ms: 1500 }] : [] } });
const OPENS = [{ type: "tab_open", recording_marker: true, tab: TAB }, { type: "popup", recording_marker: true, tab: TAB }];
const FILE = { type: "download_observed", value: VALUE, tab: TAB };
const PLAIN = '<a href="/NAVAll.txt" target="_blank">Complete NAV Report</a>';
const each = (html) => `<script>k = 0</script>${html}`;
// One tab per row (a new one, or the same one again when the link names it), showing /row?n=1, 2...
const ROWS = (target) => each(`<a href="#" onclick="window.open('/row?n=' + (++k), '${target}'); return false">Complete NAV Report</a>`);
const loop = (...steps) => ({ type: "for_each", items: "names", as: "row", max_iterations: 5, steps });

const text = (body, headers = {}) => (res) => { res.writeHead(200, { "content-type": "text/plain", ...headers }); res.end(body); };
const html = (body) => (res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(body); };

// `answer(path, how many times it was asked, method)` serves every address but the first page.
async function run(home, answer, steps, how = {}) {
  const asked = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/") return html(`<h1>Download</h1>${home}`)(res);
    if (req.url === "/favicon.ico") return res.writeHead(404).end();
    asked.push(`${req.method} ${req.url}`);
    return answer(req.url, asked.filter((a) => a.endsWith(` ${req.url}`)).length, req.method)(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({ headless: true });
  const inputs = { names: "a, b" };
  const saved = () => Object.keys(inputs).filter((k) => /^downloaded_file_\d+$/.test(k)).map((k) => fs.readFileSync(inputs[k]));
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const queue = [];
    const names = [];
    const listen = (p) => p.on("download", (d) => {
      names.push(d.suggestedFilename());
      queue.push(d.path().then((path) => ({ path, filename: d.suggestedFilename() })));
    });
    listen(page);
    context.on("page", listen);
    let error = null;
    const done = await runPlan(page, [{ type: "navigate", url: `http://127.0.0.1:${server.address().port}/` }, ...steps], inputs, 0, "opened-file",
      { downloadQueue: queue, dialogQueue: [], context, ...how }).catch((e) => { error = e; });
    return { error, notes: done && done.proof.notes, bytes: saved(), files: saved().map(String), names, asked, left: queue.length };
  } finally {
    await browser.close();
    server.close();
  }
}

const passed = (r) => { assert.ifError(r.error); return r; };

test("a file that opened in a tab is saved, byte for byte, once, and the site is asked once", async () => {
  const r = passed(await run(PLAIN, () => text(REPORT), [click(), ...OPENS, FILE]));
  assert.deepStrictEqual([r.files, r.left, r.names, r.asked], [[REPORT], 0, ["NAVAll.txt"], ["GET /NAVAll.txt"]]);
});

test("a one-time link: the report the tab shows is saved, never a second answer", async () => {
  for (const headers of [{}, { "cache-control": "no-store" }]) {
    const r = passed(await run(PLAIN, (_p, n) => text(n === 1 ? REPORT : "This link has expired", headers), [click(), ...OPENS, FILE]));
    assert.deepStrictEqual([r.files, r.asked.length], [[REPORT], 1]);
  }
});

test("a posted form's own file is saved, not what a plain request for its address gets", async () => {
  const form = '<form method="post" action="/made" target="_blank"><button>Complete NAV Report</button></form>';
  const same = "Date;Account;Name;Amount\n".repeat(20);
  const r = passed(await run(form, (_p, _n, method) => text(`${same}${method === "POST" ? "MINE" : "EVERYONE"}`), [click("", "button"), ...OPENS, FILE]));
  assert.deepStrictEqual([r.files, r.names, r.asked], [[`${same}MINE`], ["made.txt"], ["POST /made"]]);
});

test("a file the browser keeps no copy of still comes out byte for byte", async () => {
  const cases = [
    [Buffer.from([0x63, 0xe9, 0x80, 0x0d, 0x0a]), "text/plain; charset=windows-1252"],
    [Buffer.from("\ufeffRs \u20b9 100\r\n"), "text/plain; charset=utf-8"],
    [Buffer.from("Rs \u20b9 100\r\n"), "text/plain"], // no encoding said: the browser reads it as something else
  ];
  for (const [bytes, type] of cases) {
    const r = passed(await run(PLAIN, () => text(bytes, { "content-type": type, "cache-control": "no-store", "content-length": bytes.length }), [click(), ...OPENS, FILE]));
    assert.deepStrictEqual(r.bytes, [bytes], type);
  }
});

test("a file that cannot be copied exactly is not saved, and the run says so", async () => {
  const bad = Buffer.from([0x61, 0xff, 0xfe, 0x62]);
  const r = await run(PLAIN, () => text(bad, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }), [click(), ...OPENS, FILE]);
  assert.match(String(r.error), /no exact copy could be saved/);
  assert.deepStrictEqual(r.files, []);
});

// PG-14: the run saved the exact file and still said "I couldn't confirm that ... finished"; a scheduled run stopped there.
const SAVED = { ...FILE, source_step_key: "k-file" };
const SENT = { type: "download_observed", source_step_key: "k-file", tab: TAB0, value: JSON.stringify({ url: "http://x/r.csv", suggested_filename: "r.csv" }) };
const attached = () => text(REPORT, { "content-disposition": 'attachment; filename="r.csv"' });
// As on the real sites: the file comes only after the wait for a first sign that the click did something is over.
const LATE = '<a href="#" onclick="setTimeout(() => { location = \'/r.csv\'; }, 3800); return false">Complete NAV Report</a>';
const named_ = (name, more = {}) => ({ ...click(), identity_bundle: named("link", name), label: name, ...more });

test("PG-14: a file that was saved confirms the click it came from, watched or scheduled", async () => {
  for (const how of [{}, { scheduled: true }]) {
    const tab = passed(await run(PLAIN, () => text(REPORT), [click(), ...OPENS, SAVED], how));
    assert.deepStrictEqual([tab.files, tab.notes], [[REPORT], []]);
    const sent = passed(await run(LATE, attached, [click(), SENT], how));
    assert.deepStrictEqual([sent.files, sent.notes], [[REPORT], []]);
  }
});

test("PG-14: no file, or a file that was there before the click, confirms nothing", async () => {
  const dead = '<a href="#" onclick="return false">Complete NAV Report</a>';
  for (const how of [{}, { scheduled: true }]) {
    const none = await run(dead, attached, [click(), SENT], how);
    assert.match(String(none.error), /Expected a file download at this step/);
  }
  // A click nobody could judge ("can this be undone?") is not proven by the file either.
  const unknown = await run(LATE, attached, [{ ...click(), consequence_unknown: true }, SENT]);
  assert.deepStrictEqual([unknown.files.length, unknown.notes.length], [1, 1]);
  // The page sends a file by itself before the click that does nothing.
  const early = `${dead}<a href="/early.csv" id="e">Early</a><button onclick="e.click()">First</button>`;
  const first = { ...click("", "button"), identity_bundle: named("button", "First") };
  const wait = { type: "wait", value: "800" };
  const r = await run(early, attached, [first, wait, click(), SENT]);
  assert.strictEqual(r.files.length, 1);
  assert.strictEqual(r.notes.length, 1, "the dead click is still not confirmed");
  // Two presses, one of them dead: the first press's file does not stand for both.
  const two = await run(`<a href="/r.csv">One</a>${dead}`, attached, [named_("One"), click(), SENT, { ...SENT, source_step_key: "k-file-2" }]);
  assert.match(String(two.error), /Expected a file download at this step/);
});

test("in a loop each row saves the file its own click opened", async () => {
  const r = passed(await run(ROWS("_blank"), (p) => text(`REPORT ${p.slice(-1)}`), [loop(click(), ...OPENS, FILE)]));
  assert.deepStrictEqual(r.files, ["REPORT 1", "REPORT 2"]);
});

test("a link that opens every row in the same named tab saves each row's file, slow ones too", async () => {
  const slow = (p) => (res) => setTimeout(() => text(`REPORT ${p.slice(-1)}`)(res), p.endsWith("2") ? 1500 : 0);
  const r = passed(await run(ROWS("report"), slow, [loop(click(), ...OPENS, FILE)]));
  assert.deepStrictEqual(r.files, ["REPORT 1", "REPORT 2"]);
});

test("a row whose click opens no tab stops: the last row's tab is never used", async () => {
  const once = each(`<a href="#" onclick="if (!k++) window.open('/row?n=1'); return false">Complete NAV Report</a>`);
  const r = await run(once, () => text("REPORT 1"), [loop(click(), ...OPENS, FILE)]);
  assert.match(String(r.error), /Tab not found/);
  assert.deepStrictEqual(r.files, ["REPORT 1"]);
});

test("a loop resumed with a row's tab open lets go of it for the next row, and keeps a tab opened before the loop", () => {
  const pages = [];
  const context = { on() {}, pages: () => pages };
  const [first, shared, rows] = [0, 1, 2].map(() => ({ context: () => context, isClosed: () => false }));
  pages.push(first, shared, rows);
  const registry = createTabRegistry(first);
  registry.pages.set("tab_1", rows).set("tab_2", shared);
  registry.siteTabs.add("tab_2");
  freshTabs(registry, tabsNow(registry), OPENS);
  assert.deepStrictEqual([...registry.pages.keys()], ["tab_0", "tab_2"]);
});

test("in a loop the last row's tab never proves this row's words", async () => {
  const pages = (second) => (p) => html(`<h1>${p.endsWith("1") ? "Order saved" : second}</h1>`);
  const steps = [loop(click("Order saved"), ...OPENS)];
  passed(await run(ROWS("_blank"), pages("Order saved"), steps));
  assert.match(String((await run(ROWS("_blank"), pages("Order rejected"), steps)).error), /did not show/);
});

test("the same file sent as a download this time is taken from the download, never saved twice", async () => {
  const inputs = {};
  const page = { evaluate: () => { throw new Error("the tab must not be asked"); } };
  await executeStep(page, { type: "download_observed", value: VALUE }, inputs, { downloadQueue: [Promise.resolve({ path: "/runs/r1/NAVAll.txt" })] });
  assert.strictEqual(inputs.downloaded_file, "/runs/r1/NAVAll.txt");
});

test("a recorded ordinary download is never taken from whatever file the tab shows", async () => {
  const page = { evaluate: () => { throw new Error("the tab must not be asked"); } };
  const step = { type: "download_observed", value: JSON.stringify({ url: "http://x/a.txt", suggested_filename: "a.txt" }) };
  await assert.rejects(() => executeStep(page, step, {}, { downloadQueue: [] }), /none arrived within/);
});

test("a web page in place of the file stops the run and says so", async () => {
  const r = await run(PLAIN, () => html("<h1>Please sign in</h1>"), [click(), ...OPENS, FILE]);
  assert.match(String(r.error), /showed a web page instead of the file/);
});

test("a \"preparing your report\" page is waited on until the file comes", async () => {
  const wait = '<a href="/wait" target="_blank">Complete NAV Report</a>';
  const answer = (p) => (p === "/wait" ? html('<meta http-equiv="refresh" content="2;url=/NAVAll.txt">Preparing your report') : text(REPORT));
  assert.deepStrictEqual(passed(await run(wait, answer, [click(), ...OPENS, FILE])).files, [REPORT]);
});

test("the person's words are found in the tab the click opened, at the click and at the end", async () => {
  const goal = click("Scheme Code");
  goal.validation.assertions[0].goal = true;
  passed(await run(PLAIN, () => text(REPORT), [goal, ...OPENS]));
});

test("words that are on neither page still fail, words on the clicked page alone still pass", async () => {
  const r = await run(PLAIN, () => text(REPORT), [click("Quarterly total"), ...OPENS]);
  assert.match(String(r.error), /did not show|Verification failed/);
  passed(await run(PLAIN, () => text(REPORT), [click("Complete NAV"), ...OPENS]));
});

test("recovery looks in the opened tab too before it presses again", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const [clicked, opened] = [await context.newPage(), await context.newPage()];
    await opened.setContent("<h1>Order saved</h1>");
    const step = click("Order saved");
    const ask = (openedTab) => guardDecision(clicked, step, {}, { counts: { "Order saved": 0 } }, createActionGuard(step, { acted: true, openedTab }));
    assert.strictEqual(await ask(async () => opened), "recovered");
    assert.notStrictEqual(await ask(null), "recovered");
  } finally {
    await browser.close();
  }
});
