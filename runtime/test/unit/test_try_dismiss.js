"use strict";
// BUG-21 — "close it if it is there" must look where the button was recorded: inside its frame. It looked in the
// top page only, found nothing, and the run still passed with the banner left open.
const test = require("node:test");
const assert = require("node:assert");

const { HANDLERS } = require("../../app/handlers");

function fakePage() {
  const clicks = [];
  const locator = (where, found) => ({
    count: async () => (found ? 1 : 0),
    first() { return this; },
    elementHandle: async () => ({ ownerFrame: async () => null, evaluate: async () => null }), // it sits in no popup
    click: async () => { if (!found) throw new Error("nothing there"); clicks.push(where); },
  });
  const frame = { locator: (sel) => locator("frame " + sel, sel === "#close") };
  const page = {
    locator: (sel) => locator("top " + sel, sel === "iframe[title=\"Banner\"]"),
    frameLocator: () => frame,
    waitForTimeout: async () => {},
    keyboard: { press: async () => { clicks.push("Escape"); } },
  };
  return { page, clicks };
}

test("try_dismiss clicks a button recorded inside a frame", async () => {
  const { page, clicks } = fakePage();
  await HANDLERS.try_dismiss(page, {
    type: "try_dismiss",
    candidates: ["#close"],
    timeout_ms: 50,
    identity_bundle: { frame_chain: [{ signals: [{ selector: "iframe[title=\"Banner\"]", durability: 0.85 }] }] },
  }, {});
  assert.deepStrictEqual(clicks, ["frame #close"]);
});
