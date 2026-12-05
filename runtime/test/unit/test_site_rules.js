"use strict";
const test = require("node:test");
const assert = require("node:assert");
const r = require("../../app/site_rules");
const cases = require("../fixtures/site_rules_cases.json");

test("the shape of a date is read from an example, and an ambiguous one is never guessed", () => {
  for (const [example, shape] of cases.date_shape) assert.deepStrictEqual(r.dateShape(example), shape, example);
});

test("dates are written the way the site writes them", () => {
  for (const c of cases.date_format) assert.strictEqual(r.formatDate(c.value, c.shape, c.valueOrder), c.out, JSON.stringify(c));
});

test("numbers are written the way the site writes them", () => {
  for (const c of cases.number_format) assert.strictEqual(r.formatNumber(c.value, r.numberShape(c.example)), c.out, JSON.stringify(c));
});

test("a cookie notice is declined or closed; accept and decision popups are never pressed", () => {
  for (const c of cases.notice) assert.strictEqual(r.noticeButton(c.text, c.buttons), c.out, JSON.stringify(c));
});

test("the page is ready only when it is quiet, calm and unchanged, and giving up is said", () => {
  for (const c of cases.ready) assert.deepStrictEqual(r.pageReady(c.samples), c.out, c.name);
});

test("a download counts only when the file is there and not empty", () => {
  for (const [stat, out] of cases.arrived) assert.strictEqual(r.fileArrived(stat), out);
});

test("a row is found across pages up to a bound, and never guessed between two", async () => {
  const pages = [[{ id: "a" }], [{ id: "b" }, { id: "c" }], [{ id: "d" }]];
  const walk = (match, max) => {
    let at = 0;
    return r.findRowAcrossPages({ readRows: async () => pages[at], isMatch: match, goNext: async () => (at + 1 < pages.length ? !!++at : false), maxPages: max });
  };
  assert.deepStrictEqual(await walk((x) => x.id === "c", 10), { kind: "found", page: 2, row: { id: "c" } });
  assert.deepStrictEqual(await walk((x) => x.id === "z", 10), { kind: "absent", pages: 3 });
  assert.deepStrictEqual(await walk((x) => x.id === "z", 2), { kind: "unknown", pages: 2 });
  assert.deepStrictEqual(await walk((x) => x.id === "b" || x.id === "c", 10), { kind: "ambiguous" });
});

test("failures the runtime now names get their own code", () => {
  const { mapErrorToCode } = require("../../app/tracker");
  const { failureKind } = require("../../app/failure_response");
  assert.strictEqual(mapErrorToCode(Object.assign(new Error("x"), { tiedLabels: ["a", "b"] })), "pick_ambiguous");
  assert.strictEqual(mapErrorToCode(Object.assign(new Error("x"), { fileNotDownloaded: true, badInput: true })), "file_not_downloaded");
  assert.strictEqual(failureKind({ fileNotDownloaded: true, badInput: true }), "file_not_downloaded");
});
