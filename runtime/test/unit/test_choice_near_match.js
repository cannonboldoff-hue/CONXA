"use strict";
// The safety pattern for near matches (docs/Positioning-Local-First.md §7): trusted order, one clear
// winner, codes and numbers exact, nothing near before a step that cannot be undone, and the pick said out loud.
const test = require("node:test");
const assert = require("node:assert");
const { matchOption, nearPickNote } = require("../../app/choice");

const opts = (...labels) => labels.map((label) => ({ label, value: label.toLowerCase().replace(/\W+/g, "_") }));
const pick = (value, labels, how) => (matchOption(value, opts(...labels), how) || {}).label || null;

test("starts-with, then all the words, then spelling, and only a clear winner", () => {
  assert.strictEqual(pick("QR", ["QR Recent", "Annual"]), "QR Recent");
  assert.strictEqual(pick("QR", ["QR Recent", "QR Old"]), null);
  assert.strictEqual(pick("report annual", ["Annual Tax Report", "Monthly Report"]), "Annual Tax Report");
  assert.strictEqual(pick("report", ["Annual Tax Report", "Monthly Report"]), null);
  assert.strictEqual(pick("Maharastra", ["Maharashtra", "Karnataka"]), "Maharashtra");
  assert.strictEqual(pick("QA", ["QR", "Other"]), null);                    // short values are never spelling-matched
  assert.strictEqual(pick("Austrla", ["Austria", "Austral"]), null);      // two spellings equally close
});

test("codes and numbers match exactly", () => {
  assert.strictEqual(pick("1234", ["12345", "999"]), null);
  assert.strictEqual(pick("INV-10", ["INV-100", "INV-200"]), null);
  assert.strictEqual(pick("FY 2025", ["FY 2025 Final", "FY 2024 Final"]), "FY 2025 Final");
  assert.strictEqual(pick("Account 1234", ["Account 1235", "Accounts"]), null);
});

test("before a step that cannot be undone only the option's own name will do", () => {
  assert.strictEqual(pick("QR", ["QR Recent"], { strict: true }), null);
  assert.strictEqual(pick("qr recent", ["QR Recent"], { strict: true }), "QR Recent");
});

test("a near pick is said in plain words, an exact one is not", () => {
  assert.strictEqual(nearPickNote("QR", { label: "QR Recent", value: "qr" }), null);
  assert.strictEqual(nearPickNote("QR", { label: "QR Recent", value: "r1" }),
    'You asked for "QR". I picked "QR Recent" (closest match).');
  assert.strictEqual(nearPickNote(" qr recent ", { label: "QR Recent", value: "r1" }), null);
});

test("a run is strict about picks ahead of an irreversible step, and reports a near one", async () => {
  const { markPick, takePickNote } = require("../../app/run");
  const steps = [{ type: "select" }, { type: "click", destructive: true }, { type: "select" }];
  markPick(steps, 0);
  markPick(steps, 2);
  assert.deepStrictEqual([steps[0]._strict_pick, steps[2]._strict_pick], [true, false]);

  const state = { warnings: [] };
  const step = { _pick_note: "You asked for X." };
  takePickNote(state, step);
  takePickNote(state, step);
  assert.deepStrictEqual(state.warnings, ["You asked for X."]);
});

test("a changed letter is another word, never a spelling slip", () => {
  assert.strictEqual(pick("Iceland", ["Ireland", "Norway"]), null);
  assert.strictEqual(pick("Slovakia", ["Slovenia"]), null);
  assert.strictEqual(pick("Austrla", ["Austria"]), null);                 // short: could be anything
  assert.strictEqual(pick("Maharashtar", ["Maharashtra"]), "Maharashtra"); // two letters swapped
});

test("every near pick in a group of boxes is said", () => {
  const { nearPickNotes } = require("../../app/choice");
  const options = opts("Annual Report", "Summary");
  assert.deepStrictEqual(nearPickNotes("annual, Summary", options), ['You asked for "annual". I picked "Annual Report" (closest match).']);
  assert.deepStrictEqual(nearPickNotes(["Summary"], options), []);
});
