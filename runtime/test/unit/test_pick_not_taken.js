"use strict";

// MD-42: a choice the page never took must not pass. After typing a city the list still showed the old suggestions; the
// pick read it once, pressed nothing, and the step passed because its only check was optional and said "no".

const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");
const { HANDLERS } = require("../../app/handlers");
const { provesLanded } = require("../../app/proof/assertions");

let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(async () => { await browser.close(); });

const tracker = { emit() {}, newRun() {}, flush() {} };
const OPTION = { value: "Mumbai", label: "Mumbai", selector: "[aria-label='Mumbai']" };
const pick = (over = {}) => ({
  type: "select_option", value: "Mumbai", source_step_key: "rec7",
  identity_bundle: { signals: [{ engine: "attr", selector: "[data-code='mum']", durability: 0.96 }], fingerprint: { role: "option", tag: "li", inner_text: "Mumbai" }, frame_chain: [] },
  handler_hints: { control_kind: "choice", choice: { kind: "aria_listbox", multi: false, group_label: "Where from?", opener_selector: "", options: [OPTION] } },
  validation: { assertions: [{ type: "text_present", target: "Use the arrows", required: false, timeout_ms: 200 }] },
  ...over,
});
// The city box keeps Goa unless Mumbai is picked. `draw` fills the list; choose() is what a row does when pressed.
const site = async (script, rowEvent = "onclick") => {
  const page = await browser.newPage();
  await page.setContent(`<input id="from" value="Goa"><ul role="listbox" aria-label="Where from?" id="l"></ul><p id="tick"></p><script>
    const l = document.getElementById("l");
    window.presses = [];
    function choose(t) { window.presses.push(t); document.getElementById("from").value = t; l.style.display = "none"; }
    const draw = (rows) => { l.innerHTML = rows.map((t) => '<li role="option" ${rowEvent}="choose(\\'' + t + '\\')">' + t + '</li>').join(""); };
    ${script}</script>`);
  return page;
};
const from = (page) => page.inputValue("#from");
const run = (page, step) => runPlan(page, [step], {}, 0, "pick", { tracker });

test("MD-42: the list shows the old suggestions first: the pick waits for the new ones and picks the city", async () => {
  const page = await site('draw(["Goa", "Goa Velha"]); setTimeout(() => draw(["Mumbai", "Navi Mumbai"]), 900);');
  await run(page, pick());
  assert.strictEqual(await from(page), "Mumbai");
  await page.close();
});

test("MD-42: a list that never shows the choice fails the step, though its only check is optional", async () => {
  const page = await site('draw(["Goa", "Goa Velha"]); let n = 0; const t = setInterval(() => { document.getElementById("tick").textContent = "loading " + n; if (++n > 40) clearInterval(t); }, 100);');
  await assert.rejects(() => run(page, pick()), /does not show exactly one choice called "Mumbai"/);
  assert.strictEqual(await from(page), "Goa");
  assert.deepStrictEqual(await page.evaluate(() => window.presses), []);
  await page.close();
});

test("MD-42: a missing choice with only an address pattern that always held does not pass", async () => {
  const page = await site('draw(["Goa"]); let n = 0; const t = setInterval(() => { document.getElementById("tick").textContent = "loading " + n; if (++n > 40) clearInterval(t); }, 100);');
  const step = pick({ validation: { assertions: [{ type: "url_pattern", target: "^about:", required: false, timeout_ms: 200 }] } });
  await assert.rejects(() => run(page, step), /does not show exactly one choice/);
  await page.close();
});

test("MD-42: a press that threw is not done because an optional check said no, or an address pattern held anyway", async () => {
  for (const a of [{ type: "text_present", target: "Saved" }, { type: "url_pattern", target: "^about:" }]) {
    const page = await browser.newPage();
    // A cover appears under the press, so the click goes to the cover; the page is still moving when the checks are read again.
    await page.setContent(`<button id="b" style="position:absolute;left:0;top:0">Keep</button><p id="tick" style="margin-top:60px"></p><script>
      document.getElementById("b").addEventListener("mousedown", () => { const c = document.createElement("div"); c.style.cssText = "position:fixed;inset:0"; document.body.append(c); setTimeout(() => c.remove(), 50);
        let n = 0; const t = setInterval(() => { document.getElementById("tick").textContent = "loading " + n; if (++n > 12) clearInterval(t); }, 100); });</script>`);
    const step = { type: "click", source_step_key: "rec1", identity_bundle: { signals: [{ engine: "css-id", selector: "#b", durability: 0.9 }], fingerprint: { role: "button", tag: "button", inner_text: "Keep" }, frame_chain: [] },
      validation: { assertions: [{ ...a, required: false, timeout_ms: 200 }] } };
    await assert.rejects(() => run(page, step), /did not reach the button/);
    await page.close();
  }
});

test("a list that picks on mouse-down and closes is a pick, not a press that went elsewhere", async () => {
  const page = await site('draw(["Mumbai"]);', "onmousedown");
  await HANDLERS.select_option(page, pick(), {});
  assert.deepStrictEqual(await page.evaluate(() => window.presses), ["Mumbai"]);
  await page.close();
});

test("a row the page ignores stops the run, pressed once", async () => {
  const page = await site('draw(["Mumbai", "Goa"]); choose = () => { window.presses.push("Mumbai"); };');
  await assert.rejects(() => run(page, pick()), /"Mumbai" was pressed in the list, but the page did not take it/);
  assert.deepStrictEqual(await page.evaluate(() => window.presses), ["Mumbai"]);
  await page.close();
});

test("review 1: a dead row that only takes the cursor out of the box is not a pick", async () => {
  const page = await site('draw(["Mumbai", "Goa"]); choose = () => { window.presses.push("Mumbai"); };');
  await page.focus("#from");
  await assert.rejects(() => run(page, pick()), (e) => /did not take it/.test(e.message) && e.actionMayHaveTakenEffect === true);
  assert.deepStrictEqual(await page.evaluate(() => window.presses), ["Mumbai"]);
  await page.close();
});

test("review 2: a list that picks on mouse-down and fades away is a pick", async () => {
  const page = await site('draw(["Mumbai"]); choose = (t) => { window.presses.push(t); document.getElementById("from").value = t; l.style.pointerEvents = "none"; setTimeout(() => { l.style.display = "none"; }, 400); };', "onmousedown");
  await run(page, pick());
  assert.deepStrictEqual(await page.evaluate(() => window.presses), ["Mumbai"]);
  await page.close();
});

test("review 2: a press that went to a cover is not a pick, whatever words the cover brings", async () => {
  const page = await site('draw(["Mumbai"]); choose = () => { const c = document.createElement("div"); c.style.cssText = "position:fixed;inset:0"; c.textContent = "Loading"; document.body.append(c); };', "onmousedown");
  await assert.rejects(() => run(page, pick()), (e) => /did not reach/.test(e.message) && e.actionMayHaveTakenEffect === true);
  await page.close();
});

test("review 4: an ignored press that cannot be undone, or that sent data, says to check before running again", async () => {
  const pageStatus = require("../../app/page/page_status");
  for (const [script, over] of [["", { destructive: true }], ['fetch("http://sent.test/x", { method: "POST" }).catch(() => {});', {}]]) {
    const page = await browser.newPage();
    pageStatus.attach(page);
    await page.route("http://sent.test/**", (r) => r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, body: "ok" }));
    await page.setContent(`<ul role="listbox" aria-label="Where from?"><li role="option" onclick='window.n = (window.n || 0) + 1; ${script}'>Mumbai</li></ul>`);
    await assert.rejects(() => run(page, pick(over)), (e) => /before running this again/.test(e.message) && e.actionMayHaveTakenEffect === true && e.couldntConfirm === true);
    assert.strictEqual(await page.evaluate(() => window.n), 1);
    await page.close();
  }
});

test("review 3: a slow save that reached its page is done, sent once", async () => {
  let posts = 0;
  const server = require("node:http").createServer((q, r) => {
    if (q.method === "POST") { posts++; setTimeout(() => { r.writeHead(303, { location: "/done" }); r.end(); }, 4000); return; }
    r.setHeader("content-type", "text/html");
    r.end(q.url === "/done" ? "<h1>Done</h1>" : '<form method="post" action="/save"><button id="b">Save</button></form>');
  }).listen(0);
  try {
    for (const destructive of [true, false]) {
      posts = 0;
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await run(page, { type: "click", destructive, source_step_key: "rec1", identity_bundle: { signals: [{ engine: "css-id", selector: "#b", durability: 0.9 }], fingerprint: { role: "button", tag: "button", inner_text: "Save" }, frame_chain: [] },
        validation: { assertions: [{ type: "url_pattern", target: "/done", required: false, timeout_ms: 5000 }] } });
      assert.strictEqual(posts, 1);
      await page.close();
    }
  } finally { server.close(); }
});

test("picks that leave the list open are taken: a mark on the row, words elsewhere, a slow page, a row chosen already", async () => {
  const took = {
    mark: 'choose = () => l.children[0].setAttribute("aria-selected", "true");',
    chip: 'choose = () => { document.getElementById("tick").textContent = "Mumbai"; };',
    slow: 'choose = () => setTimeout(() => { l.style.display = "none"; }, 4000);',
    already: 'l.children[0].setAttribute("aria-selected", "true"); choose = () => {};',
  };
  for (const [name, script] of Object.entries(took)) {
    const page = await site(`draw(["Mumbai", "Goa"]); ${script}`);
    await assert.doesNotReject(() => HANDLERS.select_option(page, pick(), {}), name);
    await page.close();
  }
});

test("a list redrawn all the time never gets another row pressed", async () => {
  const page = await site('let n = 0; const t = setInterval(() => { draw(++n % 2 ? ["Mumbai", "Goa"] : ["Goa", "Mumbai"]); if (n > 60) clearInterval(t); }, 25);');
  await HANDLERS.select_option(page, pick(), {}).catch(() => {});
  assert.ok((await page.evaluate(() => window.presses)).every((p) => p === "Mumbai"));
  await page.close();
});

test("only a check that could tell the difference proves an action that threw", () => {
  const r = (type, answer, more = {}) => ({ type, answer, ok: answer !== "no", required: false, ...more });
  const v = (...results) => ({ pass: !results.some((x) => x.required && !x.ok), results });
  assert.strictEqual(provesLanded(v(r("text_present", "no"))), false);
  assert.strictEqual(provesLanded(v(r("text_present", "cant_tell"))), false);
  const address = v(r("url_pattern", "yes", { target: "/done$" }));
  assert.strictEqual(provesLanded(address), false);
  assert.strictEqual(provesLanded(address, { url: "https://x.test/done" }), false);
  assert.strictEqual(provesLanded(address, { url: "https://x.test/form" }), true);
  assert.strictEqual(provesLanded(v()), false);
  assert.strictEqual(provesLanded(null), false);
  assert.strictEqual(provesLanded(v(r("url_changed", "yes"), r("value_equals", "no", { required: true }))), false);
  assert.strictEqual(provesLanded(v(r("url_changed", "yes", { required: true }), r("text_present", "no"))), true);
  assert.strictEqual(provesLanded(v(r("value_equals", "yes", { required: true }))), true);
});
