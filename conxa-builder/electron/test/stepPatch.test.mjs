// Plain node:test for what Human Edit sends on Save (renderer/src/lib/stepPatch.ts).
//   node --experimental-strip-types --test test/stepPatch.test.mjs

import assert from "node:assert/strict";
import test from "node:test";
import { changedOnly } from "../renderer/src/lib/stepPatch.ts";

const navigate = (name, url) => ({
  semantic_description: name,
  url,
  action: { action: "navigate", url },
  validation: { wait_for: { type: "url_change", target: url, timeout: 60000 }, success_conditions: { url }, assertions: [] },
});

test("renaming a step sends only the name", () => {
  assert.deepEqual(changedOnly(navigate("New", "https://a.test"), navigate("Old", "https://a.test")), { semantic_description: "New" });
});

test("nothing edited sends nothing", () => {
  assert.deepEqual(changedOnly(navigate("Old", "https://a.test"), navigate("Old", "https://a.test")), {});
});

test("a new address sends the address and the waits that name it, not the untouched checks", () => {
  const sent = changedOnly(navigate("Old", "https://b.test"), navigate("Old", "https://a.test"));
  assert.deepEqual(Object.keys(sent), ["url", "action", "validation"]);
  assert.deepEqual(Object.keys(sent.validation), ["wait_for", "success_conditions"]);
});

test("a key the saved form never had is sent", () => {
  const next = { check_kind: "text", check_text: "Saved" };
  assert.deepEqual(changedOnly(next, { check_kind: "url", check_pattern: "/a" }), next);
});
