"use strict";
// site_rules.js — rules the runtime follows so ordinary website quirks do not stop a run. Every function here is pure
// (or takes the page's own reads as arguments), so each has a fixture in test/fixtures/site_rules_cases.json.
//
// 1. Dates and numbers are typed the way the SITE writes them (read from what was recorded), not the way the caller wrote them.
// 2. A row in a table is found by its content across the pages the table has, up to a bound.
// 3. "Page ready" means the network is quiet, nothing says it is busy and the page stopped changing, for a bounded time.
// 4. A cookie banner may be accepted (owner, 2026-12-06). Terms of service and every other agreement are never accepted,
//    and a decision popup is never touched.
// 5. A download counts only when the file is there and not empty.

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

// ── 4. cookie banners and notices ────────────────────────────────────────────────────────────────────────────────────

const NOTICE_HINT = /\b(cookie|cookies|privacy|consent|gdpr|we use|tracking|notice)\b/i;
const DECLINE = /^(reject( all| non-?essential)?|decline( all)?|deny|only (necessary|essential)( cookies)?|necessary only|no thanks|not now|dismiss|close|got it|×|x)$/i;
const ACCEPT = /\b(accept|agree|allow|ok|yes|continue|enable|opt in)\b/i;
const DECISION = /\b(delete|remove|replace|overwrite|discard|pay|send|submit|publish|confirm|save|keep both|cancel subscription)\b/i;

const COOKIE_NOTICE = /\bcookies?\b|\bgdpr\b|\btracking technolog|\b(value|respects?) your privacy\b|\bprivacy (preference|choice|setting)s?\b/i;
const AGREEMENT = /\bterms\b|\bconditions\b|\bt ?& ?cs?\b|\btos\b|\beula\b|\bagreements?\b|\bcontracts?\b|\blicen[cs](e|es|ing)\b/i;
const ACCEPTS = /\b(accept|agree|allow|enable|opt[\s-]?in|ok|okay|yes|got it|understood|understand|continue)\b/i;
// An "accept" that also does something else, or says no, is not an accept of cookies.
const NOT_AN_ACCEPT = /\b(delete|remove|replace|overwrite|discard|pay|buy|purchase|order|checkout|subscribe|send|submit|publish|transfer|cancel|decline|reject|don'?t|do not|opt[\s-]?out)\b/i;
// "Save preferences" and "Confirm my choices" belong to a cookie notice; any other save, confirm or delete does not.
const PREFERENCE = /\b(preferences?|choices?|settings?|selections?|cookies?)\b/i;

/** May the button labelled `label` be pressed to accept this notice? Only when the words around it (`text`) are about
 * cookies and not about terms or any other agreement, and none of its `buttons` makes it a decision. */
function mayAcceptCookies(text, label, buttons) {
  const words = `${text || ""} ${label || ""}`;
  if (!COOKIE_NOTICE.test(String(text || "")) || AGREEMENT.test(words)) return false;
  if ((buttons || []).some((b) => DECISION.test(b) && !DECLINE.test(b) && !PREFERENCE.test(b))) return false;
  return ACCEPTS.test(String(label || "")) && !NOT_AN_ACCEPT.test(String(label));
}

/** For a notice with `text` and visible `buttons` (labels): the way to refuse or close it, or null when it offers none.
 * It never picks an "accept" (that is mayAcceptCookies) and no run calls it yet. */
function noticeButton(text, buttons) {
  const labels = (buttons || []).map((b) => String(b || "").trim()).filter(Boolean);
  if (!NOTICE_HINT.test(String(text || "")) || labels.some((l) => DECISION.test(l) && !DECLINE.test(l))) return null;
  const pick = labels.find((l) => DECLINE.test(l) && !ACCEPT.test(l.replace(/^got it$/i, "")));
  return pick || null;
}

// ── 5. a file that arrived ───────────────────────────────────────────────────────────────────────────────────────────

/** `stat` is {exists, size}. A file that is not there, or empty, is not a download. */
const fileArrived = (stat) => !!(stat && stat.exists === true && Number(stat.size) > 0);

module.exports = { parseDate, dateShape, formatDate, numberShape, formatNumber, findRowAcrossPages, pageReady, mayAcceptCookies, noticeButton, fileArrived, MONTHS };
