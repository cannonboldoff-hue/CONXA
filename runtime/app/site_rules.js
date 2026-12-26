"use strict";
// site_rules.js — rules the runtime follows so ordinary website quirks do not stop a run. Every function here is pure
// (or takes the page's own reads as arguments), so each has a fixture in test/fixtures/site_rules_cases.json.
//
// 1. Dates and numbers are typed the way the SITE writes them (read from what was recorded), not the way the caller wrote them.
// 2. A row in a table is found by its content across the pages the table has, up to a bound.
// 3. "Page ready" means the network is quiet, nothing says it is busy and the page stopped changing, for a bounded time.
// 4. A download counts only when the file is there and not empty.

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// ── 1. dates and numbers ─────────────────────────────────────────────────────────────────────────────────────────────

const realDate = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/** A date as `[y, m, d]` from "2026-12-31", "31/12/2026" (day first only when the first part is above 12) or "12/31/2026". */
function parseDate(text) {
  const t = String(text == null ? "" : text).trim();
  const real = (ymd) => (realDate(...ymd) ? ymd : null); // "31/02/2026" is no date
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (m) return real([+m[1], +m[2], +m[3]]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return +m[1] > 12 ? real([+m[3], +m[2], +m[1]]) : null; // ambiguous without a reading: the caller must say
  return null;
}

/** The shape a site writes dates in, from one example the recording typed: {order, sep, pad} or null. */
function dateShape(example) {
  const m = /^(\d{1,4})([-/. ])(\d{1,2})\2(\d{1,4})$/.exec(String(example || "").trim());
  if (!m) return null;
  const [a, sep, b, c] = [m[1], m[2], m[3], m[4]];
  if (a.length === 4) return { order: "YMD", sep, pad: b.length === 2 };
  if (c.length !== 4) return null;
  if (+a > 12) return { order: "DMY", sep, pad: b.length === 2 };
  if (+b > 12) return { order: "MDY", sep, pad: a.length === 2 };
  return null; // 03/04/2026 could be either: never guessed
}

/** `value` (any of the forms parseDate reads, or [y,m,d] given with `valueOrder`) written in the site's shape. */
function formatDate(value, shape, valueOrder) {
  if (!shape) return null;
  let ymd = Array.isArray(value) ? value : parseDate(value);
  if (!ymd && valueOrder) {
    const m = /^(\d{1,4})[-/. ](\d{1,2})[-/. ](\d{1,4})$/.exec(String(value).trim());
    if (m) ymd = valueOrder === "DMY" ? [+m[3], +m[2], +m[1]] : valueOrder === "MDY" ? [+m[3], +m[1], +m[2]] : [+m[1], +m[2], +m[3]];
  }
  if (!ymd) return null;
  const [y, mo, d] = ymd;
  if (!realDate(y, mo, d)) return null;
  const two = (n) => (shape.pad ? String(n).padStart(2, "0") : String(n));
  const parts = shape.order === "YMD" ? [y, two(mo), two(d)] : shape.order === "DMY" ? [two(d), two(mo), y] : [two(mo), two(d), y];
  return parts.join(shape.sep);
}

/** The shape a site writes numbers in, from one example: {decimal, thousands, places} or null. */
function numberShape(example) {
  const t = String(example || "").trim();
  if (!/^-?[\d.,' ]+\d$/.test(t)) return null;
  const last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  const tail = last >= 0 ? t.slice(last + 1) : "";
  const decimalMark = last >= 0 && tail.length !== 3 ? t[last] : "";
  const groupMark = (t.match(/[.,' ]/g) || []).find((c) => c !== decimalMark) || (decimalMark === "" && last >= 0 ? t[last] : "");
  const indian = /\d,\d\d,\d{3}(?!\d)/.test(t);
  return { decimal: decimalMark, thousands: groupMark || "", places: decimalMark ? tail.length : 0, indian };
}

/** A plain number (a JS number or "1234.5") written in the site's shape; null when it cannot be written there unchanged. */
function formatNumber(value, shape) {
  const text = String(value);
  if (!shape || !/^-?\d+(\.\d+)?$/.test(text)) return null; // "1.234,56" and "" are not plain numbers
  if ((text.split(".")[1] || "").replace(/0+$/, "").length > shape.places) return null; // never rounded away
  const n = Number(text);
  const [whole, frac] = Math.abs(n).toFixed(shape.places).split(".");
  let grouped = whole;
  if (shape.thousands && shape.indian) {
    const last3 = whole.slice(-3), rest = whole.slice(0, -3);
    grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, shape.thousands) + shape.thousands + last3 : last3;
  } else if (shape.thousands) {
    grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, shape.thousands);
  }
  return (n < 0 ? "-" : "") + grouped + (frac ? shape.decimal + frac : "");
}

// ── 2. a row across pages ────────────────────────────────────────────────────────────────────────────────────────────

/** Look for a row on this page and on every next page, up to `maxPages`. `readRows()` gives the rows now showing,
 * `isMatch(row)` says whether it is the one, `goNext()` moves to the next page and returns false when there is none.
 * One match is the answer; two on the same page or across pages mean "ambiguous"; none anywhere means "absent". The
 * pages are read to the end even after a match, so a caller that acts must first go back to `found.page`; a bound
 * reached before the end is "unknown", match or not. */
async function findRowAcrossPages({ readRows, isMatch, goNext, maxPages = 10 }) {
  let found = null;
  for (let page = 1; page <= maxPages; page++) {
    const hits = (await readRows()).filter(isMatch);
    if (hits.length + (found ? 1 : 0) > 1) return { kind: "ambiguous" };
    if (hits.length === 1) found = { kind: "found", page, row: hits[0] };
    if (!(await goNext())) return found || { kind: "absent", pages: page };
  }
  return { kind: "unknown", pages: maxPages }; // more pages than the bound: neither found nor proven absent
}

// ── 3. page ready ────────────────────────────────────────────────────────────────────────────────────────────────────

/** `samples` are looks at the page, oldest first: {t (ms), pending (requests in flight), busy (aria-busy or a spinner showing),
 * sig (a short fingerprint of the visible page)}. Ready when the last `quietMs` of looks are all quiet and unchanged. */
function pageReady(samples, { quietMs = 600, maxMs = 15000 } = {}) {
  if (!samples.length) return { ready: false };
  const last = samples[samples.length - 1];
  const started = samples[0].t;
  // The window is the last `quietMs` of looks plus the one just before it, so a change right at its edge is seen.
  const first = samples.findIndex((s) => s.t >= last.t - quietMs);
  const window = samples.slice(Math.max(0, first - 1));
  const covers = last.t - window[0].t >= quietMs;
  const calm = window.every((s) => s.pending === 0 && !s.busy && s.sig === last.sig);
  if (covers && calm) return { ready: true };
  return last.t - started >= maxMs ? { ready: false, gaveUp: true } : { ready: false };
}

// ── 4. a file that arrived ───────────────────────────────────────────────────────────────────────────────────────────

/** `stat` is {exists, size}. A file that is not there, or empty, is not a download. */
const fileArrived = (stat) => !!(stat && stat.exists === true && Number(stat.size) > 0);

module.exports = { parseDate, dateShape, formatDate, numberShape, formatNumber, findRowAcrossPages, pageReady, fileArrived, MONTHS };
