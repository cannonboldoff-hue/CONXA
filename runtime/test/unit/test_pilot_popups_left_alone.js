"use strict";
// PG-42: the popups a run never closes by itself.
const test = require("node:test");
const assert = require("node:assert");
const { click, COVER, cover, b, X, dialog, layer, PAGE, run } = require("../fixtures/pilot_popups_page");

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
