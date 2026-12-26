"use strict";
// PG-42: a popup that asks the person to sign in, and what only looks like one.
const test = require("node:test");
const assert = require("node:assert");
const { openPage, click, COVER, cover, b, X, dialog, layer, PAGE, run } = require("../fixtures/pilot_popups_page");
const { addressHoldsTheStep } = require("../../app/run");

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
  const page = await openPage();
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
