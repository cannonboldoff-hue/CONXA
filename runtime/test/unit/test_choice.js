"use strict";
// Unit tests for the pure multiple-choice replay math (runtime/app/popups/choice.js). No browser, no
// mocks — every function here is pure by construction (see the file's own header comment).

const test = require("node:test");
const assert = require("node:assert");

const { matchOption, matchOptions, optionsSummary } = require("../../app/popups/choice");

const GENDER_OPTIONS = [
  { value: "male", label: "Male", selector: "#g1" },
  { value: "female", label: "Female", selector: "#g2" },
  { value: "other", label: "Other", selector: "#g3" },
];

test("matchOption: exact label match", () => {
  assert.deepStrictEqual(matchOption("Female", GENDER_OPTIONS), GENDER_OPTIONS[1]);
});

test("matchOption: exact value match", () => {
  assert.deepStrictEqual(matchOption("male", GENDER_OPTIONS), GENDER_OPTIONS[0]);
});

test("matchOption: case/whitespace/punctuation variants normalize", () => {
  assert.deepStrictEqual(matchOption("  FEMALE  ", GENDER_OPTIONS), GENDER_OPTIONS[1]);
  assert.deepStrictEqual(matchOption("Other!", GENDER_OPTIONS), GENDER_OPTIONS[2]);
});

test("matchOption: unique prefix match", () => {
  assert.deepStrictEqual(matchOption("F", GENDER_OPTIONS), GENDER_OPTIONS[1]);
});

test("matchOption: ambiguous prefix returns null, never guesses", () => {
  const opts = [
    { value: "male", label: "Male" },
    { value: "married", label: "Married" },
  ];
  assert.strictEqual(matchOption("M", opts), null);
});

test("matchOption: no match returns null", () => {
  assert.strictEqual(matchOption("nonbinary", GENDER_OPTIONS), null);
});

test("matchOption: empty/missing value returns null", () => {
  assert.strictEqual(matchOption("", GENDER_OPTIONS), null);
  assert.strictEqual(matchOption(null, GENDER_OPTIONS), null);
  assert.strictEqual(matchOption(undefined, GENDER_OPTIONS), null);
});

test("matchOption: exact match wins even when it would also be an ambiguous prefix elsewhere", () => {
  const opts = [
    { value: "m", label: "Male" },
    { value: "mr", label: "Married" },
  ];
  assert.deepStrictEqual(matchOption("m", opts), opts[0]);
});

test("matchOptions: array input resolves each pick", () => {
  const picked = matchOptions(["Male", "Other"], GENDER_OPTIONS);
  assert.deepStrictEqual(picked, [GENDER_OPTIONS[0], GENDER_OPTIONS[2]]);
});

test("matchOptions: comma-separated string input", () => {
  const picked = matchOptions("Male, Other", GENDER_OPTIONS);
  assert.deepStrictEqual(picked, [GENDER_OPTIONS[0], GENDER_OPTIONS[2]]);
});

test("matchOptions: any unknown member fails the whole call", () => {
  assert.strictEqual(matchOptions("Male, nonbinary", GENDER_OPTIONS), null);
});

test("matchOptions: empty/missing value means no picks, not an error", () => {
  assert.deepStrictEqual(matchOptions("", GENDER_OPTIONS), []);
  assert.deepStrictEqual(matchOptions(null, GENDER_OPTIONS), []);
  assert.deepStrictEqual(matchOptions(undefined, GENDER_OPTIONS), []);
});

test("matchOptions: de-duplicates repeated picks", () => {
  const picked = matchOptions("Male, Male", GENDER_OPTIONS);
  assert.deepStrictEqual(picked, [GENDER_OPTIONS[0]]);
});

test("optionsSummary: joins labels for the bad-input error message", () => {
  assert.strictEqual(optionsSummary(GENDER_OPTIONS), "Male, Female, Other");
});

test("optionSelector: a selector shared by the group falls back to group name + value", () => {
  const { optionSelector } = require("../../app/popups/choice");
  const shared = ["male", "female", "other"].map((v) => ({ value: v, label: v, selector: 'input[name="gender"]' }));
  const choice = { kind: "radio", group_key: "gender", options: shared };
  assert.strictEqual(optionSelector(shared[1], choice), 'input[type="radio"][name="gender"][value="female"]');
  assert.strictEqual(
    optionSelector(shared[0], { ...choice, kind: "checkbox" }),
    'input[type="checkbox"][name="gender"][value="male"]',
  );
});

test("optionSelector: a quote in the value is escaped", () => {
  const { optionSelector } = require("../../app/popups/choice");
  const shared = [{ value: 'a"b', selector: "x" }, { value: "c", selector: "x" }];
  assert.strictEqual(
    optionSelector(shared[0], { kind: "radio", group_key: "g", options: shared }),
    'input[type="radio"][name="g"][value="a\\"b"]',
  );
});

test("optionSelector: distinct selectors are used as recorded", () => {
  const { optionSelector } = require("../../app/popups/choice");
  const choice = { kind: "radio", group_key: "gender", options: GENDER_OPTIONS };
  assert.strictEqual(optionSelector(GENDER_OPTIONS[1], choice), "#g2");
});

test("optionSelector: no group name to fall back on keeps the recorded selector", () => {
  const { optionSelector } = require("../../app/popups/choice");
  const shared = [{ value: "a", selector: ".x" }, { value: "b", selector: ".x" }];
  assert.strictEqual(optionSelector(shared[0], { kind: "radio", options: shared }), ".x");
});

// EZ-36: an older recording cut a long option's words at 120 characters; it still has to find the one live option.
const LONG = "Team-managed Last created For teams who want to control their own working processes and practices in a self-contained space.";
const CUT_OPTIONS = [
  { value: LONG.slice(0, 120), label: LONG.slice(0, 120), selector: "#o1" },
  { value: "Company-managed For teams who work with others across many spaces in a standard way.", label: "Company-managed For teams who work with others across many spaces in a standard way.", selector: "#o2" },
];

test("matchOption: the full words of an option cut at 120 characters pick that option", () => {
  assert.strictEqual(matchOption(LONG, CUT_OPTIONS), CUT_OPTIONS[0]);
  assert.strictEqual(matchOption(LONG.slice(0, 120), CUT_OPTIONS), CUT_OPTIONS[0]);
});

test("matchOption: a short label is never taken as the start of longer words", () => {
  const opts = [{ value: "bug", label: "bug", selector: "#a" }, { value: "x", label: "enhancement", selector: "#b" }];
  assert.strictEqual(matchOption("bug report", opts, { strict: true }), null);
});

test("liveOptionIndex: a label cut at 120 characters finds the one live option that starts with it", () => {
  const { liveOptionIndex } = require("../../app/handlers");
  const live = [LONG, "Company-managed For teams who work with others across many spaces in a standard way."];
  assert.strictEqual(liveOptionIndex(LONG.slice(0, 120), live), 0);
  assert.strictEqual(liveOptionIndex(LONG.slice(0, 120), [LONG, LONG + " Also"]), -1);
  assert.strictEqual(liveOptionIndex("Team-managed", live), -1);
});
