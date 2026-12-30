"use strict";
// LFB-032: a name contained in another never cuts a number in two ("Pick item 2" is not part of "Pick item 27"), and
// several candidates that all score under the confidence threshold are a miss, not a tie.

const test = require("node:test");
const assert = require("node:assert");
const { resolve, scoreCandidate, DEFAULT_CONFIDENCE_THRESHOLD } = require("../../app/page/resolver");

// The shipped lf-inf pack's step 4: the compiler dropped the number from the role signal.
const FP = { role: "button", tag: "button", inner_text: "Pick item 27", input_type: "button",
  anchor_phrases: ["Endless list"], section_heading: "Endless list" };
const signals = [{ engine: "role", selector: 'internal:role=button[name="Pick item"]', durability: 0.9 }];
const rootOf = (nodes) => ({ queryAll: () => nodes });
const button = (text) => ({ role: "button", tag: "button", name: text, text, inputType: "button",
  anchorNeighbors: [] });
const items = (n) => Array.from({ length: n }, (_, i) => button(`Pick item ${i + 1}`));

test("20 look-alikes without the recorded item are a miss, never ambiguous, never 'Pick item 2'", () => {
  const r = resolve(signals, FP, rootOf(items(20)));
  assert.ok(!r.node);
  assert.ok(!r.ambiguous, "none of them is the recorded element");
});

test("30 buttons: 'Pick item 27' is picked with a clear margin", () => {
  const r = resolve(signals, FP, rootOf(items(30)));
  assert.strictEqual(r.node && r.node.name, "Pick item 27");
  assert.ok(r.margin >= 0.15);
});

test("a bare 'Pick item' (the number dropped) is not the recorded item either", () => {
  assert.ok(!resolve(signals, FP, rootOf([...items(20), button("Pick item")])).node);
});

test("'Pick item 2' scores the same as 'Pick item 3' for 'Pick item 27'", () => {
  assert.strictEqual(scoreCandidate(button("Pick item 2"), FP, true), scoreCandidate(button("Pick item 3"), FP, true));
});

test("'Page 1' never stands in for 'Page 12', nor 'Invoice 105' for 'Invoice 10'", () => {
  const link = (t) => ({ role: "link", name: t, text: t, anchorNeighbors: [] });
  const sig = [{ engine: "css-structural", selector: "a", durability: 0.3 }];
  assert.ok(!resolve(sig, { tag: "a", role: "link", inner_text: "Page 12" }, rootOf([link("Page 1"), link("Page 4")])).node);
  assert.ok(!resolve(sig, { tag: "a", role: "link", inner_text: "Invoice 10" }, rootOf([link("Invoice 105"), link("Invoice 7")])).node);
});

// Near-misses: these must keep working.
test("a lone 'Inbox' still matches the recorded 'Inbox 3' (the count is gone)", () => {
  const fp = { tag: "a", role: "link", inner_text: "Inbox 3" };
  const inbox = { role: "link", name: "Inbox", text: "Inbox", anchorNeighbors: [] };
  assert.ok(scoreCandidate(inbox, fp) >= 0.5);
  assert.strictEqual(resolve([{ engine: "css-structural", selector: "a", durability: 0.3 }], fp, rootOf([inbox])).node, inbox);
});

test("two 'Edit' buttons that both match the recording stay ambiguous", () => {
  const fp = { tag: "button", role: "button", inner_text: "Edit" };
  const edit = () => ({ role: "button", name: "Edit", text: "Edit", anchorNeighbors: [] });
  const r = resolve([{ engine: "role", selector: 'internal:role=button[name="Edit"]', durability: 0.9 }], fp, rootOf([edit(), edit()]));
  assert.ok(r.ambiguous);
  assert.ok(scoreCandidate(edit(), fp, true) >= DEFAULT_CONFIDENCE_THRESHOLD);
});

test("a CJK name without spaces contained in a longer one keeps its contained credit", () => {
  const fp = { tag: "button", role: "button", inner_text: "提交" };
  const live = { role: "button", name: "提交订单", text: "提交订单", anchorNeighbors: [] };
  assert.ok(scoreCandidate(live, fp, true) > 0);
});

// OD-R2-2: a rename heal never crosses a different number.
test("a renamed element heals onto a new number? never; onto a vanished count? yes", () => {
  const heal = (was, now) => resolve(
    [{ engine: "role", selector: "button", durability: 0.9 }],
    { tag: "button", role: "button", recorded_name: was, section_heading: "S" },
    rootOf([{ role: "button", tag: "button", name: now, text: now, sectionHeading: "S", anchorNeighbors: [] }]),
    { requireCorroboration: true, confidenceThreshold: 0 });
  assert.ok(!heal("Pick item 27", "Pick item 3").node);
  assert.ok(heal("Inbox 3", "Inbox").node);
  assert.ok(heal("Save", "Save changes").node);
});
