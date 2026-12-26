"use strict";
// PG-42 (docs/testing/22-PILOT-GATE-RESULTS.md; owner, 2026-12-26): the run closes no popup by itself, cookie notices
// included. A person watching deals with it, a run nobody watches stops and names it. Only an advert's layer is moved away.
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.CONXA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-popups-"));
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "400";
process.env.CONXA_HANDOVER_INCALL_MS = "20000";
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { runPlan, addressHoldsTheStep } = require("../../app/run");

let browser;
test.before(async () => { browser = await chromium.launch({ headless: true }); });
test.after(async () => { await browser.close(); });

const click = (name, over = {}) => ({ type: "click", selector: `internal:role=button[name="${name}"]`, validation: { assertions: [] }, ...over, identity_bundle: {
  signals: [{ engine: "role", selector: `internal:role=button[name="${name}"]`, durability: 0.9 }],
  fingerprint: { role: "button", tag: "button", inner_text: name }, frame_chain: [], shadow_path: [] } });

// Every press and every close is written down, so the page itself says what the run did.
const PAGE = (popup, script = "") => `<button onclick="did('send')">Send</button>${popup}<script>
  window.log = []; window.did = (what) => log.push(what);
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-x]"); if (b) { did("popup:" + (b.ariaLabel || b.innerText)); b.closest("[data-p]").remove(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") did("escape"); });
  ${script}</script>`;
const COVER = "position:fixed;inset:0;background:#fff";
const cover = `style="${COVER}"`;
const b = (label) => `<button data-x>${label}</button>`;
const X = '<button data-x aria-label="Close">x</button>';
const dialog = (inner) => `<div data-p role="dialog" aria-modal="true" ${cover}>${inner}</div>`;
const layer = (inner) => `<div data-p ${cover}>${inner}</div>`;

async function run(html, steps, { watched = true, person = null, url = "http://desk.test/" } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("http://desk.test/**", (r) => r.fulfill({ contentType: "text/html", body: html }));
  await page.route(/doubleclick/, (r) => r.fulfill({ contentType: "text/html", body: "<button>Buy</button>" }));
  await page.route("http://slow.test/", () => {}); // never answers
  let error = null;
  const running = runPlan(page, [{ type: "navigate", url }, ...structuredClone(steps)], {}, 0, "popups",
    { downloadQueue: [], dialogQueue: [], answerPopups: watched, ...(person ? { context } : {}) }).catch((e) => { error = e; });
  if (person) await person(page);
  await running;
  const log = await page.evaluate(() => window.log);
  await context.close();
  return { error, log };
}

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

// ── What it never closes ────────────────────────────────────────────────────────────────────────────────────────────

const LEFT_ALONE = {
  "a cookie notice with Reject": [dialog(`<p>We use cookies to improve your visit.</p>${b("Accept all")}${b("Reject all")}`), /We use cookies/],
  "a known consent tool": [`<div id="onetrust-banner-sdk" data-p ${cover}><p>We value your privacy</p>${b("Accept")}</div>`, /We value your privacy/],
  "a cookie bar over the button": [`<div data-p style="position:fixed;top:0;left:0;right:0;height:200px;background:#fff">We store cookies on your device. ${b("Decline")}${b("Accept")}</div>`, /We store cookies/],
  "a tip": [dialog(`<h2>New here?</h2>${b("Got it")}`), /New here\?/],
  "a newsletter that names its cookie policy": [dialog(`<h2>Join our newsletter</h2><p>See our cookie policy</p>${b("No thanks")}${X}`), /newsletter/],
  "a newsletter with a box": [dialog(`<h2>Join our newsletter</h2><p>We use cookies</p><input aria-label="Email">${X}`), /newsletter/],
  "a promo the site did not mark as a dialog": [layer(`<h2>20% off</h2>${X}${b("Buy now")}`), /20% off/],
  "a choice": [dialog(`<h2>Keep both files?</h2>${b("Keep both")}${b("Cancel")}`), /Keep both files\?/],
  "a choice whose text speaks of cookies": [dialog(`<h2>Delete this?</h2><p>We use cookies to remember you.</p>${b("Delete")}${b("Reject")}${X}`), /Delete this\?/],
  "an invitation that mentions cookies": [dialog(`<h2>Bob invited you</h2><p>We use cookies to improve your visit.</p>${b("Accept")}${b("Decline")}`), /Bob invited you/],
  "a message without a heading that mentions cookies": [dialog(`<div>Your export is ready</div><div>We use cookies.</div>${b("OK")}`), /export is ready/],
  "terms to agree to": [dialog(`<h2>Our terms</h2><p>We use cookies. By continuing you accept our Terms of Use.</p>${b("Accept")}${b("Decline")}`), /Our terms/],
  "a cookie notice that offers no refusal": [dialog(`<p>We use cookies.</p>${b("Accept all")}${b("Manage")}`), /We use cookies/],
  "a cookie notice with a plain Got it": [dialog(`<p>This site uses cookies.</p>${b("Got it")}`), /uses cookies/],
  "a consent that opens with cookies": [dialog(`<h2>Consent</h2><p>We use cookies.</p><p>Your PAN and income details are shared with our partners.</p>${b("I agree")}${b("Close")}`), /Consent/],
  "a consent to something else that mentions cookies": [dialog(`<h2>Consent</h2><p>I hereby consent to Aadhaar based e-KYC. This portal uses cookies.</p>${b("Accept")}${b("Close")}`), /Consent/],
  "a consent layer that mentions cookies": [layer(`<h2>Consent to share your health records</h2><p>Dr Rao will see your records.</p><small>This site uses cookies.</small>${b("I agree")}${b("Decline")}`).replace("data-p", 'data-p class="consent"'), /health records/],
  "an alert to turn on that mentions cookies": [dialog(`<h2>Shipment tracking</h2><p>Turn on SMS alerts for the customer?</p><small>We use cookies.</small>${b("Yes")}${b("Later")}`), /Shipment tracking/],
  "pay or accept": [dialog(`<h2>Your choice</h2><p>We use cookies.</p>${b("Accept all")}${b("Subscribe without ads")}`), /Your choice/],
  "a popup scrolled so its box is out of view": [`<div data-p role="dialog" style="${COVER};overflow:auto"><h2>Your details</h2>${X}<p style="height:3000px"></p><input aria-label="Name"></div>`, /Your details/],
  "one whose own element has no size": [`<div data-p role="dialog" aria-modal="true"><div ${cover}><h2>Your details</h2>${X}</div></div>`, /Your details/],
  "one with a separate backdrop": [`<div ${cover}></div><div data-p role="dialog" style="position:fixed;top:40%;left:40%;background:#fff"><h2>What is new</h2>${b("Close")}</div>`, /What is new/],
};
for (const [what, [popup, named]] of Object.entries(LEFT_ALONE)) {
  test(`left alone and named when nobody watches: ${what}`, async () => {
    const { error, log } = await run(PAGE(popup), [click("Send")], { watched: false });
    assert.deepStrictEqual(log, []);
    assert.ok(error && !error.forkPause);
    assert.match(error.message, named);
  });
  test(`left alone before a step that cannot be undone: ${what}`, async () => {
    const { error, log } = await run(PAGE(popup), [click("Send", { destructive: true })]);
    assert.deepStrictEqual(log, []);
    assert.ok(error && !error.forkPause);
    assert.match(error.message, named);
  });
}

test("the page's own Reject button beside a cookie line in the footer is never pressed", async () => {
  const { log } = await run(PAGE(`<div style="position:fixed;inset:0"><main><h1>Invoice 12</h1>${b("Reject")}${b("Approve")}</main><footer>We use cookies</footer></div>`), [click("Send")], { watched: false });
  assert.deepStrictEqual(log, []);
});

test("an agent's nomination and an Escape close nothing", async () => {
  for (const over of [{ _dismiss_escape: true }, { _dismiss_selector: "[data-x]" }]) {
    const { log } = await run(PAGE(dialog(`<h2>New here?</h2>${b("Got it")}`)), [click("Send", over)], { watched: false });
    assert.deepStrictEqual(log, []);
  }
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
  const { validateForkAnswer } = require("../../app/fork_pause");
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
const { popupAt } = require("../../app/dismiss_patterns");
const closeOf = async (html, candidates = ["[data-x]"]) => {
  const page = await browser.newPage();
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
  const { onlyPersonAnswers } = require("../../app/dismiss_patterns");
  const page = await browser.newPage();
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

// ── A sign-in popup ─────────────────────────────────────────────────────────────────────────────────────────────────

const SIGN_IN = {
  "a password box": dialog(`<h2>Welcome back</h2><input type="password">${b("Sign in")}${X}`),
  "a password box in a frame": dialog(`<h2>Welcome back</h2><iframe srcdoc="<input type=password>"></iframe>${X}`),
  "a password box in an unmarked layer": layer(`<h2>Welcome back</h2><input type="password">${X}`),
  "a password box scrolled out of view": `<div data-p role="dialog" style="${COVER};overflow:auto">${X}<p style="height:3000px"></p><input type="password"></div>`,
  "a password box and a Submit": dialog(`<h2>Welcome to the desk</h2><input type="password">${b("Submit")}`),
  "words only": dialog(`<h2>Your session has expired</h2>${b("OK")}`),
  "a sign-in title": dialog(`<h2>Sign in to continue</h2>${b("Sign in")}`),
};
for (const [what, popup] of Object.entries(SIGN_IN)) {
  test(`a sign-in popup is recognised and nothing on it is pressed: ${what}`, async () => {
    for (const watched of [true, false]) {
      const { error, log } = await run(PAGE(popup), [click("Send")], { watched });
      assert.deepStrictEqual(log, []);
      assert.ok(error && !error.forkPause);
      assert.strictEqual(error.signInPopup, true);
      assert.ok(!error.actionMayHaveTakenEffect);
      assert.match(error.message, /popup/i);
    }
  });
}

test("a sign-in popup inside a web component is recognised", async () => {
  const { error, log } = await run(PAGE(`<div data-p ${cover}><p id="host"></p>${X}</div>`, 'document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<input type=password>";'), [click("Send")]);
  assert.deepStrictEqual(log, []);
  assert.strictEqual(error.signInPopup, true);
});

test("a sign-in popup that opens when the step is pressed says the step may have acted", async () => {
  const html = `<button onclick="did('send');document.body.insertAdjacentHTML('beforeend', document.getElementById('t').innerHTML)">Send</button><template id="t">${SIGN_IN["a password box"]}</template><script>window.log=[];window.did=(w)=>log.push(w);</script>`;
  const { error, log } = await run(html, [click("Send", { destructive: true, validation: { assertions: [{ type: "selector_present", target: "#sent", required: true, timeout_ms: 300 }] } })]);
  assert.deepStrictEqual(log, ["send"]);
  assert.strictEqual(error.signInPopup, true);
  assert.strictEqual(error.actionMayHaveTakenEffect, true);
});

const NOT_SIGN_IN = {
  "an offer to sign in": dialog(`<h2>Sign in to save your results</h2>${b("Sign in")}${b("Not now")}`),
  "a session still running": dialog(`<h2>Still there?</h2><p>You will be logged out in 2 minutes.</p>${b("Stay")}`),
  "a password to approve a payment": dialog(`<h2>Enter your password to approve this payment</h2><input type="password">${b("Approve")}${X}`),
  "a PIN to authorise a payment": dialog(`<h2>Authorise payment of 5,000</h2><input type="password">${b("OK")}`),
  "a password asked to confirm": dialog(`<h2>Confirm your password</h2><input type="password">${b("Confirm")}`),
};
for (const [what, popup] of Object.entries(NOT_SIGN_IN)) {
  test(`not taken for a sign-in: ${what}`, async () => {
    const { error, log } = await run(PAGE(popup), [click("Send")], { watched: false });
    assert.deepStrictEqual(log, []);
    assert.ok(error && !error.signInPopup);
    assert.match(error.message, /popup/i);
  });
}

test("a password that approves a payment does not make the page a sign-in page", async () => {
  const { isAuthFailure } = require("../../app/run");
  const page = await browser.newPage();
  await page.route("http://desk.test/**", (r) => r.fulfill({ contentType: "text/html", body: "" }));
  await page.goto("http://desk.test/pay");
  for (const [html, expected] of [[NOT_SIGN_IN["a password to approve a payment"], false], [SIGN_IN["a password box"], true], ['<input type="password">', true]]) {
    await page.setContent(html);
    assert.strictEqual(await isAuthFailure(page, [], click("Send")), expected, html);
  }
  await page.close();
});

test("a drawer waiting off screen and a hidden form are no sign-in popup", async () => {
  for (const html of ['<div role="dialog" style="position:fixed;top:0;right:-400px;width:300px"><input type="password"></div>', `<div role="dialog" style="${COVER};opacity:0;pointer-events:none"><input type="password"></div>`]) {
    const { error, log } = await run(PAGE(html + dialog(`<h2>New here?</h2>${b("Got it")}`)), [click("Send")], { watched: false });
    assert.deepStrictEqual(log, []);
    assert.ok(!error.signInPopup);
    assert.match(error.message, /New here/);
  }
});

test("after a sign-in the run picks up at the step only when nothing before it can have set anything", () => {
  const page = { url: () => "http://desk.test/orders" };
  const nav = { type: "navigate", url: "http://desk.test/orders" };
  const opened = { type: "click", validation: { assertions: [{ type: "url_pattern", target: "/orders$" }] } };
  const at = (steps) => addressHoldsTheStep([...steps, { type: "click" }], steps.length, page, { what: "orders" });
  assert.strictEqual(at([]), true);
  assert.strictEqual(at([nav]), true);
  assert.strictEqual(at([nav, { type: "wait" }, { type: "extract" }]), true);
  assert.strictEqual(at([{ type: "navigate", url: "http://desk.test/{{what}}" }]), true, "an address with an input in it");
  assert.strictEqual(at([{ type: "click" }, opened]), false, "a client picked before is forgotten by the site");
  assert.strictEqual(at([{ type: "navigate", url: "http://desk.test/pick?client=B" }, nav]), false);
  assert.strictEqual(at([{ type: "navigate", url: "http://desk.test/orders?client=B" }]), false, "it was sent on");
  assert.strictEqual(at([nav, { type: "fill" }]), false, "what was typed is gone");
  assert.strictEqual(at([nav, { type: "click" }]), false);
});
