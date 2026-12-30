"use strict";
// A pick the person settled once is not asked again, and what is kept is only labels they chose.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mem = require("../../app/popups/pick_memory");

test("a chosen label is found again for the same step and the same words, however they are written", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-picks-"));
  mem.remember(dir, "ws_1", "pay", "step_a", "QR", "QR Recent");
  const kept = mem.load(dir, "ws_1", "pay");
  assert.strictEqual(mem.recall(kept, "step_a", " qr "), "QR Recent");
  assert.strictEqual(mem.recall(kept, "step_b", "QR"), null);               // another step
  assert.strictEqual(mem.recall(kept, "step_a", "QRS"), null);              // other words
  assert.deepStrictEqual(mem.load(dir, "ws_2", "pay"), {});                  // another workspace
  assert.deepStrictEqual(Object.values(JSON.parse(fs.readFileSync(path.join(dir, "picks", "ws_1", "pay.json"), "utf8"))), ["QR Recent"]);
});

test("an unreadable file means nothing is remembered, and the oldest are dropped past 200", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-picks-"));
  fs.mkdirSync(path.join(dir, "picks", "w"), { recursive: true });
  fs.writeFileSync(path.join(dir, "picks", "w", "s.json"), "{not json");
  assert.deepStrictEqual(mem.load(dir, "w", "s"), {});
  for (let n = 0; n < 205; n++) mem.remember(dir, "w", "s", "k" + n, "v", "L" + n);
  const kept = mem.load(dir, "w", "s");
  assert.strictEqual(Object.keys(kept).length, 200);
  assert.strictEqual(mem.recall(kept, "k0", "v"), null);
  assert.strictEqual(mem.recall(kept, "k204", "v"), "L204");
});

test("a saved pick never crosses to another value that only looked the same", () => {
  assert.notStrictEqual(mem.keyOf("s", "महाराष्ट्र"), mem.keyOf("s", "गोवा"));
  assert.notStrictEqual(mem.keyOf("s", "A+"), mem.keyOf("s", "A-"));
  assert.notStrictEqual(mem.keyOf("s", "-500"), mem.keyOf("s", "500"));
  assert.strictEqual(mem.keyOf("s", " QR "), mem.keyOf("s", "qr"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-picks-"));
  mem.remember(dir, "w", "s", "step", "\u{1F600}", "Smile");
  assert.strictEqual(mem.recall(mem.load(dir, "w", "s"), "step", "महाराष्ट्र"), null);
});

test("an element answer holds for every step that names that element, a plain pick stays per step", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-picks-"));
  mem.remember(dir, "w", "gh", "step_2@element", "Repository name *", "Repository name*");
  mem.remember(dir, "w", "gh", "step_5", "QR", "QR Recent");
  const kept = mem.load(dir, "w", "gh");
  assert.strictEqual(mem.recall(kept, "step_3@element", "Repository name *"), "Repository name*");
  assert.strictEqual(mem.recall(kept, "step_3@element", "Other field"), null);
  assert.strictEqual(mem.recall(kept, "step_6", "QR"), null);
});

test("a pick saved for '<10' is not recalled for '>10' (LFB-031)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-picks-"));
  mem.remember(dir, "ws_1", "pay", "step_a", "<10", "Under 10");
  const kept = mem.load(dir, "ws_1", "pay");
  assert.strictEqual(mem.recall(kept, "step_a", "<10"), "Under 10");
  assert.strictEqual(mem.recall(kept, "step_a", ">10"), null);
});
