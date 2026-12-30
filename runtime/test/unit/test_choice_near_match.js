"use strict";
// The safety pattern for near matches (docs/archive/design/Positioning-Local-First.md §7): trusted order, one clear
// winner, codes and numbers exact, nothing near before a step that cannot be undone, and the pick said out loud.
const test = require("node:test");
const assert = require("node:assert");
const { matchOption, nearPickNote } = require("../../app/popups/choice");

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
  const { nearPickNotes } = require("../../app/popups/choice");
  const options = opts("Annual Report", "Summary");
  assert.deepStrictEqual(nearPickNotes("annual, Summary", options), ['You asked for "annual". I picked "Annual Report" (closest match).']);
  assert.deepStrictEqual(nearPickNotes(["Summary"], options), []);
});

test("a tie of two or three clearly different options can be put to the person; anything else cannot", () => {
  const { tiedLabels } = require("../../app/popups/choice");
  const tie = (value, labels, how) => tiedLabels(value, opts(...labels), how);
  assert.deepStrictEqual(tie("QR", ["QR Recent", "QR Old", "Annual"]), ["QR Old", "QR Recent"]);   // closest first (ASK-BELOW-90)
  assert.strictEqual(tie("QR", ["QR Recent", "Annual"]), null);                  // one winner: no question
  assert.strictEqual(tie("QR", ["Annual", "Monthly"]), null);                    // none fits: no question
  assert.strictEqual(tie("QR", ["QR 1", "QR 2", "QR 3", "QR 4"]), null);          // too many to choose between
  assert.strictEqual(tie("Save", ["Save", "Save"]), null);                       // look the same: a question cannot tell them apart
  assert.strictEqual(tie("QR", ["QR Recent", "QR Old"], { strict: true }), null); // nothing near before a step that cannot be undone
});

test("a tied pick asks only a watched run outside loops and before nothing irreversible", () => {
  const { askWhichOption } = require("../../app/run");
  const err = { tiedLabels: ["QR Recent", "QR Old"], pickAsked: "QR" };
  const ctx = (extra) => ({ answerPopups: true, slug: "s", tracker: { emit() {} }, ...extra });
  const asks = (c, state, step) => { try { askWhichOption(c, state, step, {}, 3, err); return false; } catch (e) { return e; } };
  const quiet = { loopDepth: 0, forkDepth: 0 };
  const pause = asks(ctx(), quiet, { type: "select" });
  assert.ok(pause.forkPause && pause.info.pickTie);
  assert.deepStrictEqual(pause.info.choices.map((c) => c.id), ["QR Recent", "QR Old", "__stop__"]);
  assert.strictEqual(asks(ctx({ answerPopups: false }), quiet, { type: "select" }), false);   // nobody watching
  assert.strictEqual(asks(ctx({ dryRun: true }), quiet, { type: "select" }), false);
  assert.strictEqual(asks(ctx(), { loopDepth: 1, forkDepth: 0 }, { type: "select" }), false);
  assert.ok(asks(ctx(), quiet, { type: "select", _strict_pick: true }).forkPause);              // owner OD-1: an irreversible step lies ahead, this step is not it
  assert.strictEqual(asks(ctx(), quiet, { type: "select", destructive: true }), false);        // the irreversible step itself never asks
});

test("a pick inside a loop is strict when a step that cannot be undone follows the loop", async () => {
  const { markPick } = require("../../app/run");
  const body = [{ type: "select" }];
  const inLoop = (after) => { const state = { irreversibleAfter: [after, false] }; markPick(body, 0, state); return body[0]._strict_pick; };
  assert.strictEqual(inLoop(true), true);    // the loop is followed by a send/delete
  assert.strictEqual(inLoop(false), false);
  const lone = { irreversibleAfter: [true] };   // top level: only its own list counts
  markPick(body, 0, lone);
  assert.strictEqual(body[0]._strict_pick, false);
});

test("signs, decimals and other scripts are part of a value, and an added \"not\" is its opposite", () => {
  const refused = [
    ["गोवा", ["दिल्ली"]], ["गोवा", ["दिल्ली", "Other"]], ["A+", ["A-", "B+"]], ["-500", ["500", "1000"]],
    ["500", ["-500", "5000"]], ["500", ["500.75", "5000"]], ["500", ["1,500", "5,000"]], ["José", ["Jos", "Zed"]],
    ["Applicable", ["Not Applicable", "Other"]], ["Approved", ["Not Approved", "Pending"]],
    ["Resident", ["Non-Resident", "Foreign"]], ["No", ["Not applicable", "Yes"]], ["007", ["7", "8"]],
  ];
  for (const [value, labels] of refused) {
    assert.strictEqual(pick(value, labels), null, `${value} in ${labels}`);
    assert.strictEqual(pick(value, labels, { strict: true }), null, `${value} in ${labels} (strict)`);
  }
});

test("near-miss: values that are the same still pick", () => {
  const picked = [
    ["गोवा", ["गोवा", "दिल्ली"], "गोवा"], ["a+", ["A+", "A-"], "A+"], ["josé", ["José"], "José"],
    ["Not Applicable", ["Not Applicable", "Applicable"], "Not Applicable"], ["500", ["Rs 500", "Rs 5000"], "Rs 500"],
    ["500", ["Rs. 500.00", "Rs. 5000.00"], "Rs. 500.00"], ["INV-7", ["INV-7 old", "INV-70"], "INV-7 old"],
    ["Other!", ["Other"], "Other"], ["male.", ["Male"], "Male"], ["1 May", ["11 May", "1 May 2026"], "1 May 2026"],
  ];
  for (const [value, labels, want] of picked) assert.strictEqual(pick(value, labels), want, value);
});

// LFB-031: a sign that changes what a value means is a word of its own, strict or not.
test("two values that differ only by a sign are different options (LFB-031)", () => {
  const none = (value, labels) => [{}, { strict: true }].forEach((how) => assert.strictEqual(pick(value, labels, how), null, `${value} in ${labels}`));
  none("<10", [">10", "20"]);
  none("<10", [">10", "10+"]);
  none("≥5", ["≤5", "9"]);
  none("$100", ["₹100", "200"]);
  none("€100", ["£100", "200"]);
  none("C#", ["C", "Go"]);
  none("C#", ["C", "C++"]);
  none("C", ["C#", "Go"]);
  none("10%", ["10", "20%"]);
});

test("the typographic minus is the same sign as the hyphen (LFB-031)", () => {
  assert.strictEqual(pick("−500", ["-500", "500"]), "-500");
  assert.strictEqual(pick("−500", ["-500", "500"], { strict: true }), "-500");
});

test("ordinary punctuation and signs still match (LFB-031 near misses)", () => {
  assert.strictEqual(pick("₹100", ["₹ 100", "₹200"]), "₹ 100");
  assert.strictEqual(pick("$100", ["$100.00", "$200"]), "$100.00");
  assert.strictEqual(pick("Male.", ["Male", "Female"]), "Male");
  assert.strictEqual(pick("Pvt Ltd", ["Pvt. Ltd.", "LLP"]), "Pvt. Ltd.");
  assert.strictEqual(pick("R&D", ["R&D", "Sales"]), "R&D");
  assert.strictEqual(pick("A+", ["A+", "A-"]), "A+");
  assert.strictEqual(pick("Option (A)", ["Option (A)", "Option (B)"]), "Option (A)");
  assert.strictEqual(pick("Next", ["Next →", "Back"], { strict: false }), "Next →");
  assert.strictEqual(pick("M", ["Male", "Female"]), "Male");
});
