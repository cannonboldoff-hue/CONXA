"use strict";
// T-BUG-12: a confirmed renamed field is found on a later step whose recorded signals all carry the old name.
const test = require("node:test");
const assert = require("node:assert");
const { resolveStep } = require("../../app/resolution");

const element = { name: "Your full name" };
const page = {
  // the one element found is marked and then looked up by that mark (MD-24)
  locator: (sel) => (sel.startsWith("[data-conxa-pin") ? element : { count: async () => 0 }),
  getByRole: (role, { name }) => ({ count: async () => (role === "textbox" && name === "Your full name" ? 1 : 0), evaluate: async () => {} }),
  url: () => "https://example.test/form",
};
const step = {
  type: "type",
  identity_bundle: { signals: [{ engine: "role", selector: 'internal:role=textbox[name="Your name"i]' }], fingerprint: { tag: "input", input_type: "text", aria_label: "Your name" } },
};

test("the name the person confirmed is used by every step on that field", async () => {
  const got = await resolveStep(page, { ...step, _saved_element: "Your full name", _landmark_recovery: true }, {});
  assert.strictEqual(got, element);
});

test("with no confirmed name the old one is still a miss", async () => {
  await assert.rejects(resolveStep(page, { ...step }, {}));
});
