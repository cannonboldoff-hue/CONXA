"use strict";
// PG-42: adverts, a run a person watches, and a recorded "close this if it shows".
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { openPage, click, cover, b, X, dialog, layer, PAGE, run } = require("../fixtures/pilot_popups_page");

// ── Adverts ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const AD = "https://googleads.g.doubleclick.net/pagead/ads";
const advert = (inner, src = AD) => `<ins ${cover}><div><iframe src="${src}" style="width:100%;height:100%"></iframe></div>${inner}</ins>`;

test("an advert's own layer is moved out of the way without a press", async () => {
  const { error, log } = await run(PAGE(advert("")), [click("Send")], { watched: false });
  assert.ifError(error);
  assert.deepStrictEqual(log, ["send"]);
});

test("a layer that is not only an advert network's frame is no advert", async () => {
  for (const layer of [advert(`<p>Your session is about to end</p>${b("Stay")}`), advert("", "http://desk.test/frame"), advert("", "https://doubleclick.net.evil.test/x"),
    advert('<iframe src="http://desk.test/frame"></iframe>'), `<div ${cover}>Advertisement ${b("Close ad")}</div>`]) {
    const { error, log } = await run(PAGE(layer), [click("Send")], { watched: false });
    assert.deepStrictEqual(log, [], layer);
    assert.ok(error);
  }
});

test("a notice with an advert in it is no advert: a picture, a web component, a box to press", async () => {
  const pic = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
  for (const inner of [`<img src="${pic}" width="300" height="200">`, `<div style="background-image:url(&quot;${pic}&quot;);width:300px;height:200px"></div>`, '<x-note></x-note>',
    '<div class="ok" onclick="did(1)" style="width:90px;height:30px"></div>', '<div class="ok" style="width:90px;height:30px;background:#07c"></div>', '<div data-host></div>', '<svg width="90" height="30"></svg>', '<canvas></canvas>']) {
    const { error, log } = await run(PAGE(advert(inner), 'const h = document.querySelector("[data-host]"); if (h) h.attachShadow({ mode: "open" }).innerHTML = "Your return was not filed";'), [click("Send")], { watched: false });
    assert.deepStrictEqual(log, [], inner);
    assert.ok(error, inner);
  }
});

test("a popup under an advert is still a person's", async () => {
  const { error, log } = await run(PAGE(dialog(`<h2>New here?</h2>${b("Got it")}`) + advert("")), [click("Send")], { watched: false });
  assert.deepStrictEqual(log, []);
  assert.match(error.message, /New here/);
});

// ── A run a person watches ──────────────────────────────────────────────────────────────────────────────────────────

test("watched: a popup with plain buttons is asked about by its buttons", async () => {
  for (const popup of [dialog(`<h2>New here?</h2>${b("Got it")}`), dialog(`<h2>Join our newsletter</h2><input aria-label="Email">${X}`)]) {
    const { error, log } = await run(PAGE(popup), [click("Send")]);
    assert.deepStrictEqual(log, []);
    assert.ok(error && error.forkPause, error && error.message);
    assert.strictEqual(error.info.personOnly, true, "a model must not answer it");
  }
});

test("an answer to such a popup counts only when it is a person's", () => {
  const { validateForkAnswer } = require("../../app/popups/fork_pause");
  assert.strictEqual(validateForkAnswer({ choice: "Got it" }, ["Got it"], [], true).valid, false);
  assert.strictEqual(validateForkAnswer({ choice: "Got it", by: "person" }, ["Got it"], [], true).valid, true);
  assert.strictEqual(validateForkAnswer({ choice: "__stop__" }, ["Got it", "__stop__"], [], true).valid, true);
});

const done = async (page) => page.locator("#__conxa_handover_banner__ button").click({ timeout: 15000 });

test("watched: any other popup is handed to the person, then the step is done once", async () => {
  for (const popup of [layer(`<h2>20% off</h2>${X}`), dialog(`<h2>Pay now?</h2>${b("Pay")}${X}`)]) {
    const { error, log } = await run(PAGE(popup), [click("Send")], { person: async (page) => {
      await page.waitForSelector("#__conxa_handover_banner__");
      assert.deepStrictEqual(await page.evaluate(() => window.log), []);
      await page.evaluate(() => { document.querySelector("[data-p]").remove(); did("person"); });
      await done(page);
    } });
    assert.ifError(error);
    assert.deepStrictEqual(log, ["person", "send"]);
  }
});

test("watched: Done with the popup still there stops the run, it does not ask for ever", async () => {
  const { error, log } = await run(PAGE(layer(`<h2>20% off</h2>${X}`)), [click("Send")], { person: done });
  assert.deepStrictEqual(log, []);
  assert.match(error.message, /20% off/);
});

// ── A recorded "close this if it shows" ─────────────────────────────────────────────────────────────────────────────

// A close carries the fingerprint of the popup it was recorded on (compiler/second_opinion.py::popup_fingerprint).
const { popupAt } = require("../../app/popups/dismiss_patterns");
const closeOf = async (html, candidates = ["[data-x]"]) => {
  const page = await openPage();
  await page.setContent(PAGE(html));
  const recorded = await popupAt(page, candidates.at(-1));
  await page.close();
  return { type: "try_dismiss", candidates, timeout_ms: 300, popup: recorded };
};
test("a recorded close still closes its own popup, one with a box included", async () => {
  for (const popup of [dialog(`<h2>Newsletter</h2><input aria-label="Email">${b("No thanks")}`), dialog(`<h2>Tip</h2>${b("Got it")}`), layer(`<h2>20% off</h2>${b("Close")}`),
    dialog(`<h2>We value your privacy</h2><p>We use cookies.</p>${b("Accept all")}<button>Reject all</button>`), layer(`<main><h2>Tip</h2>${b("Close")}</main>`)]) {
    const { error, log } = await run(PAGE(popup), [await closeOf(popup)]);
    assert.ifError(error);
    assert.strictEqual(log.length, 1, popup);
  }
});

test("a recorded close is pressed only on the popup it was recorded on, and names any other", async () => {
  const close = await closeOf(dialog(`<h2>Tip of day 3</h2><p>Filed 12 returns</p>${b("Close")}`));
  const sameWords = await run(PAGE(dialog(`<h2>Tip of day 14</h2><p>Filed 9 returns</p>${b("Close")}`)), [close]);
  assert.deepStrictEqual(sameWords.log, ["popup:Close"]);   // only its numbers moved
  const other = dialog(`<h2>Return NOT filed</h2><p>GSTIN is suspended</p>${b("Close")}`);
  for (const [recorded, html, script] of [[close, PAGE(other)], [{ ...close, popup: undefined }, PAGE(dialog(`<h2>Tip</h2>${b("Close")}`))],
    [close, PAGE("", `setTimeout(() => { document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(other)}); }, 900);`)]]) {
    const { error, log } = await run(html, [recorded, { type: "wait", ms: 1500 }, click("Send")], { watched: false });
    assert.deepStrictEqual(log, [], script);
    assert.match(error.message, /Return NOT filed|Tip/);
  }
});

test("a close button that floats by itself is told apart by the popup around it", async () => {
  const floating = (text) => layer(`<h2>${text}</h2><button data-x aria-label="Close" style="position:fixed;top:0;right:0">x</button>`);
  const close = await closeOf(floating("Tip"));
  assert.deepStrictEqual((await run(PAGE(floating("Tip")), [close])).log, ["popup:Close"]);
  assert.deepStrictEqual((await run(PAGE(floating("Return NOT filed")), [close])).log, []);
  const box = `<div data-p style="position:absolute;z-index:5;inset:0;background:#fff"><h2>Return NOT filed</h2>${b("Close")}</div>`;
  assert.deepStrictEqual((await run(PAGE(box), [{ ...close, popup: undefined }])).log, []);
});

test("the recorder and the run read a popup's words with the same function", () => {
  const bridge = fs.readFileSync(path.join(__dirname, "../../../conxa-builder/python/conxa_compile/recorder/bridge.js"), "utf8").replace(/\r/g, "");
  const flat = (t) => t.replace(/\s+/g, " ");
  assert.ok(flat(bridge).includes(flat(String(require("../../app/page_scripts").popupWords))));
});

test("a recorded close is not used on a sign-in or a choice, and never falls back to Escape", async () => {
  for (const popup of [
    dialog(`<h2>Session ended</h2><input type="password">${X}`),
    dialog(`<h2>Session ended</h2><iframe srcdoc="<input type=password>"></iframe>${X}`),
    layer(`<h2>Welcome back</h2><input type="password">${X}`),
    dialog(`<h2>Keep both files?</h2>${b("Cancel")}<button>Keep both</button>`),
    layer(`<h2>Keep both files?</h2>${b("Replace")}${b("Keep both")}`),
    layer(`<h2>Keep your draft?</h2><button>Discard draft</button><button>Keep draft</button>${b("Close")}`),
    layer(`<main><h2>Welcome back</h2><input type="password">${b("Close")}</main>`),
    layer(`<main><h2>Your session has expired</h2><button>Sign in</button>${b("Close")}</main>`),
    layer(`<main><h2>Orders</h2><p>${"An order. ".repeat(60)}</p><p>Your session has expired</p>${b("Close")}</main>`),
    layer(`<nav>Step 2</nav><h2>Keep your draft?</h2><button>Discard draft</button><button>Keep draft</button>${b("Close")}`),
    layer(`<div style="position:absolute;top:0"><h2>Keep your draft?</h2>${b("Close")}</div><button>Discard draft</button><button>Keep draft</button>`),
    dialog(`<h2>Keep your draft?</h2><p>We use cookies.</p><button>Keep draft</button>${b("Close")}`),
    dialog(`<div style="position:fixed;top:0"><h2>Keep your draft?</h2>${b("Close")}</div><button>Discard draft</button><button>Keep draft</button>`),
    dialog(`<h2>Keep your draft?</h2><a href="#">Discard draft</a><a href="/keep" class="btn">Keep draft</a>${b("Close")}`),
    `<div data-p style="position:fixed;top:0;left:0;right:0;height:80px;background:#fff">Keep your draft? <button>Discard draft</button><button>Keep draft</button>${b("Close")}</div>`,
  ]) assert.deepStrictEqual((await run(PAGE(popup), [await closeOf(popup)])).log, [], popup);
  const tip = dialog(`<h2>Tip</h2>${b("Got it")}`);
  assert.deepStrictEqual((await run(PAGE(tip), [{ ...await closeOf(tip), candidates: ["#promo-close"], fallback_escape: true }])).log, []);
});

test("a recorded close whose popup shows up late closes it when it is in the way, before a step that cannot be undone too", async () => {
  const close = await closeOf(dialog(`<h2>Tip</h2>${b("Got it")}`));
  const later = `setTimeout(() => { document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(dialog(`<h2>Tip</h2>${b("Got it")}`))}); }, 900);`;
  for (const over of [{}, { destructive: true }]) {
    const { error, log } = await run(PAGE("", later), [close, { type: "wait", ms: 1500 }, click("Send", over)], { watched: false });
    assert.deepStrictEqual(log, ["popup:Got it", "send"], error && error.message);
  }
});

test("the popup's own box is never pressed in place of its recorded button", async () => {
  const popup = `<div data-p id="box" ${cover} onclick="did('box')"><h2>Tip</h2><button>Buy now</button></div>`;
  assert.deepStrictEqual((await run(PAGE(popup), [await closeOf(popup, ["#gone", "#box"])])).log, []);
});

test("a recorded close is not pressed on a popup that could not be read", async () => {
  const { onlyPersonAnswers } = require("../../app/popups/dismiss_patterns");
  const page = await openPage();
  await page.setContent(dialog(`<h2>Keep both files?</h2><button id="c">Cancel</button><button>Keep both</button>`));
  assert.strictEqual(await onlyPersonAnswers(page.locator("#c")), true);
  await page.evaluate(() => { setTimeout(() => { const end = Date.now() + 4000; while (Date.now() < end); }, 0); });
  assert.strictEqual(await onlyPersonAnswers(page.locator("#c")), true, "a busy page");
  await page.close();
});

test("a recorded banner in the page itself is still closed when the app sits in a positioned shell", async () => {
  const { log } = await run(PAGE(`<div style="position:absolute;inset:0"><nav><button>Home</button><button>Orders</button></nav><p data-p>Tip of the day ${b("Got it")}</p></div>`), [{ type: "try_dismiss", candidates: ["[data-x]"], timeout_ms: 300 }]);
  assert.deepStrictEqual(log, ["popup:Got it"]);
});

test("a sign-in elsewhere on the page does not keep a recorded notice open", async () => {
  const { log } = await run(PAGE(`<div style="position:fixed;top:0;right:0"><input type="password"></div>${dialog(`<h2>Tip</h2>${b("Got it")}`)}`), [await closeOf(dialog(`<h2>Tip</h2>${b("Got it")}`))]);
  assert.deepStrictEqual(log, ["popup:Got it"]);
});
