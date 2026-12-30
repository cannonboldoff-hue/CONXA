"use strict";
// Pure multiple-choice replay math, extracted the same way resolver.js is kept separate from
// resolve_adapter.js and date_picker.js is kept separate from handlers/date_pick.js: nothing here touches
// Playwright or the live page, so it's unit-testable without a browser. handlers/choices.js's
// set_radio/select/select_option/set_checkbox choice branches are the adapters that turn these
// into actual locator actions — see CLAUDE.md's multiple-choice plan for the full design.
//
// Each `options` entry is {value, label, selector} (compiler/choice.py's payload shape, carried
// through handler_hints.choice.options).

function _norm(s) {
  return String(s == null ? "" : s).normalize("NFC").toLowerCase()
    .replace(/−/g, "-") // the typographic minus is the same sign as "-"
    // Letters and digits of any script are kept, and so are the marks that change a value: a sign ("A+", "-500")
    // and a number's own point or comma ("500.75", "1,500"). Everything else separates words.
    .replace(/[^\p{L}\p{M}\p{N}\p{Sc}<>=≠≤≥±≈#%+\-.,]+/gu, " ")
    // A sign that changes what a value means is a word of its own: "<10" is not ">10", "$100" not "₹100", "C#" not "C".
    .replace(/[\p{Sc}<>=≠≤≥±≈#%]/gu, " $& ")
    .replace(/(?<!\p{N})[.,]|[.,](?!\p{N})/gu, " ")
    .replace(/(?<=[\p{L}\p{N}])[+-](?=[\p{L}\p{N}])/gu, " ")
    .replace(/(^|\s)[+-]+(?=\s|$)/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Older recordings cut an option's words at 120 characters. A label that long may be only the start of the real
// words, so the whole text counts as the same option (EZ-36); a shorter label is never a start.
const RECORDED_LABEL_CUT = 120;
function isCutLabel(label) {
  return String(label == null ? "" : label).replace(/\s+/g, " ").trim().length >= RECORDED_LABEL_CUT;
}

// A sentinel distinct from both "found exactly one" (an option object) and "no match at this
// rung, keep looking" (null) -- an ambiguous rung must stop the ladder immediately rather than
// fall through to a looser one, which could resolve the ambiguity by accident into the wrong
// option. "Never guess" applies to ambiguity exactly as much as to no-match.
const AMBIGUOUS = Symbol("ambiguous");

// The options that tied at the rung that stopped the ladder; read by matchOption right after, never kept across calls.
let _lastTie = [];

function _rung(options, pred) {
  const matches = options.filter(pred);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) { _lastTie = matches; return AMBIGUOUS; }
  return null;
}

// Words with a digit in them (account numbers, ids, amounts, years): a near match must carry each one whole.
// "500" and "500.00" are the same number; "007" and "7" are not the same code.
const _PLAIN_NUMBER = /^[+-]?(0|[1-9]\d*)(\.\d+)?$/;
function _sameWord(a, b) {
  return a === b || (_PLAIN_NUMBER.test(a) && _PLAIN_NUMBER.test(b) && Number(a) === Number(b));
}
function _hasWord(words, w) {
  return words.some((x) => _sameWord(x, w));
}
const _SIGN = /^[\p{Sc}<>=≠≤≥±≈#%]$/u;
function _codesAgree(wanted, text) {
  const have = text.split(" ");
  const asked = wanted.split(" ");
  // Numbers and signs are carried whole, and an option never adds a sign the person did not write ("C" is not "C#").
  return asked.every((w) => !(/\p{N}/u.test(w) || _SIGN.test(w)) || _hasWord(have, w))
    && have.every((w) => !_SIGN.test(w) || asked.includes(w));
}
// A word that turns an option into its opposite: "Applicable" never picks "Not Applicable".
const _NEGATIONS = new Set(["not", "no", "non", "never", "without", "नहीं", "गैर"]);
function _addsNegation(wanted, text) {
  const asked = new Set(wanted.split(" "));
  return text.split(" ").some((w) => _NEGATIONS.has(w) && !asked.has(w));
}

// A value is often a slug of the label ("-500" kept as "_500", "500.75" as "500_75"): a match on the value never
// claims a number the label writes differently.
// Nor a sign the label carries and the person did not write ("c" is the slug of both "C" and "C#").
function _labelKeepsNumbers(wanted, label) {
  const have = label.split(" ");
  const asked = wanted.split(" ");
  return asked.every((w) => !/\p{N}/u.test(w) || !label.includes(w) || _hasWord(have, w))
    && have.every((w) => !_SIGN.test(w) || asked.includes(w));
}

// One letter added, dropped, or two neighbours swapped. A changed letter is another word ("Iceland", "Ireland").
function _oneSlip(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.slice(i) === long.slice(i + 1);
}

// Below this a one-letter slip is too likely to be another word.
const _MIN_SPELLING_LENGTH = 8;

// Owner 2026-12-06: a candidate that differs from what was recorded acts only at this score or higher; below it a
// person chooses (watched run) or the run stops. The margin, exact numbers/signs and the irreversible rule stay on top.
const ACT_AT_SCORE = 0.90;

// How much of the option the person wrote: the same words 1; a near match the shorter/longer share; a slip all but one letter.
function _nearScore(asked, text, slip) {
  const long = Math.max(asked.length, text.length);
  return !long ? 0 : slip ? 1 - 1 / long : Math.min(asked.length, text.length) / long;
}

/** How sure a match is, 0-1, for ranking and for the ACT_AT_SCORE gate: 1 for the same words (rungs 1-2), else the
 * best of the near rungs' score over the label and the value. 0 when nothing fits. */
function nearScore(userValue, option) {
  if (!option) return 0;
  const asked = _norm(userValue);
  const words = asked.split(" ");
  let best = 0;
  for (const text of [_norm(option.label), _norm(option.value)]) {
    if (!text) continue;
    if (text === asked) return 1;
    const slip = asked.length >= _MIN_SPELLING_LENGTH && !/\p{N}/u.test(asked) && _oneSlip(text, asked);
    const contained = text.startsWith(asked) || words.every((w) => _hasWord(text.split(" "), w));
    if (contained || slip) best = Math.max(best, _nearScore(asked, text, !contained));
  }
  return best;
}

/** True when `text` has every word asked for, but not in the order asked: "Checking to Savings" for "Savings to Checking". Both normalised. */
function _reordered(asked, text) {
  const words = asked.split(" ");
  const have = text.split(" ");
  let at = 0;
  for (const w of have) if (at < words.length && _sameWord(w, words[at])) at++;
  return at < words.length && words.every((w) => _hasWord(have, w));
}

/** The symbols _norm drops that can still tell two choices apart: "★★★" and "★★", "Rh +" and "Rh -", "A*" and "A".
 * Left out: what _norm keeps (currency, "%", "-500"), a dash or "|" between two words ("Closed - Won"), and decoration
 * (a sideways arrow, a tick, a trademark sign). */
function droppedSymbols(label) {
  const text = String(label == null ? "" : label).normalize("NFC").replace(/[−\p{Pd}]+/gu, "-");
  return (text.match(/(?![\p{Sc}<>=≠≤≥±≈#%|←→✓✔®™©]|\+\p{N})[\p{Sm}\p{So}*†‡]|(?<![\p{L}\p{M}\p{N})\]"'.%]\s*)-(?!\p{N})|-(?!\s*[\p{L}\p{N}(["'])/gu) || []).join("");
}

/** The labels a person can choose between when `userValue` fits several options equally well, else null. Only when every
 * label is different and not empty: two options that look the same to the person cannot be told apart by a question. */
function tiedLabels(userValue, options, how) {
  let tie = null;
  matchOption(userValue, options, { ...how, onTie: (opts) => { tie = opts; } });
  if (!tie || tie.length < 2 || tie.length > 3) return null;
  // Closest first (a stable sort: equal scores keep the list's order).
  tie = [...tie].sort((a, b) => nearScore(userValue, b) - nearScore(userValue, a));
  const labels = tie.map((o) => String(o.label || "").trim());
  return labels.every(Boolean) && new Set(labels.map(_norm)).size === labels.length ? labels : null;
}

/** Resolve a caller-supplied value ("male", "M", "Male ") against the recorded option set.
 * Returns the matched option, or null when nothing matches OR the match is ambiguous -- this
 * function never guesses; a null result means the caller must surface every valid option and
 * fail closed rather than act on a same-looking-but-wrong element. */
function matchOption(userValue, options, { strict = false, onTie = null, minScore = 0 } = {}) {
  let opts = Array.isArray(options) ? options.filter(Boolean) : [];
  const raw = String(userValue == null ? "" : userValue).trim();
  if (!raw || !opts.length) return null;
  const tied = () => { if (onTie) onTie(_lastTie); return null; };

  // Rung 1: exact match, label then value.
  let hit = _rung(opts, (o) => o.label === raw);
  if (hit === AMBIGUOUS) return tied();
  if (hit) return hit;
  hit = _rung(opts, (o) => o.value === raw);
  if (hit === AMBIGUOUS) return tied();
  if (hit) return hit;

  // A symbol the person wrote is part of the choice, though the rungs below do not read it: "Rh -" never picks "Rh +".
  // Without `strict` or `minScore` the caller only wants the nearest one named, so it can ask.
  const symbols = strict || minScore ? droppedSymbols(raw) : "";
  if (symbols) opts = opts.filter((o) => isCutLabel(o.label) || droppedSymbols(o.label) === symbols);

  // Rung 2: normalized match (trim/collapse-whitespace/casefold/strip-punctuation), label then
  // value -- catches case, whitespace, and punctuation variants ("male", "MALE", " Male").
  const normRaw = _norm(raw);
  if (!normRaw) return null; // only symbols ("★★★"): nothing left to compare, so "★★" would read the same
  hit = _rung(opts, (o) => _norm(o.label) === normRaw || (isCutLabel(o.label) && normRaw.startsWith(_norm(o.label))));
  if (hit === AMBIGUOUS) return tied();
  if (hit) return hit;
  const byValue = (o) => _labelKeepsNumbers(normRaw, _norm(o.label));
  hit = _rung(opts, (o) => _norm(o.value) === normRaw && byValue(o));
  if (hit === AMBIGUOUS) return tied();
  if (hit) return hit;

  // Everything below is a near match. Not before a step that cannot be undone.
  if (strict) return null;

  const words = normRaw.split(" ");
  const near = [
    // Rung 3: unique prefix match ("M" -> Male, but never when "Married" also starts with "M").
    (text) => text.startsWith(normRaw),
    // Rung 4: every word asked for is a whole word of the option.
    (text) => { const have = text.split(" "); return words.every((w) => _hasWord(have, w)); },
    // Rung 5, last: one spelling slip, only in longer values without numbers.
    (text) => normRaw.length >= _MIN_SPELLING_LENGTH && !/\p{N}/u.test(normRaw) && _oneSlip(text, normRaw),
  ];
  for (const [rung, rule] of near.entries()) {
    for (const [read, fits] of [[(o) => _norm(o.label), () => true], [(o) => _norm(o.value), byValue]]) {
      hit = _rung(opts, (o) => fits(o) && _codesAgree(normRaw, read(o)) && !_addsNegation(normRaw, read(o)) && rule(read(o)));
      if (hit === AMBIGUOUS) return tied();
      // Not sure enough, or the same words in another order ("INR to USD", owner 2026-12-25): stop here, a looser rung
      // must not answer instead.
      if (hit) return minScore && (_nearScore(normRaw, read(hit), rung === 2) < minScore || _reordered(normRaw, read(hit))) ? null : hit;
    }
  }

  return null;
}

function _picks(userValue) {
  const list = Array.isArray(userValue) ? userValue : String(userValue == null ? "" : userValue).split(",");
  return list.map((v) => String(v == null ? "" : v).trim()).filter(Boolean);
}

/** Multi-valued sibling of matchOption for checkbox groups: `userValue` is either an array of
 * picks or a comma-separated string. Returns the matched options, or null if ANY requested pick
 * fails to resolve to exactly one option -- a partial match is not a safe partial answer. */
function matchOptions(userValue, options, how) {
  const opts = Array.isArray(options) ? options.filter(Boolean) : [];
  if (userValue == null) return [];
  const picks = _picks(userValue);
  if (!picks.length) return [];
  const matched = [];
  const seenValues = new Set();
  for (const pick of picks) {
    const opt = matchOption(pick, opts, how);
    if (!opt) return null;
    if (!seenValues.has(opt.value)) {
      seenValues.add(opt.value);
      matched.push(opt);
    }
  }
  return matched;
}

/** What to tell the person when the option taken is not the one they named, or null when it is. */
function nearPickNote(userValue, option) {
  const asked = _norm(userValue);
  if (!option || _norm(option.label) === asked || _norm(option.value) === asked) return null;
  return `You asked for "${String(userValue).trim()}". I picked "${option.label || option.value}" (closest match).`;
}

/** The notes for a group of boxes: one per pick that was not named exactly. */
function nearPickNotes(userValue, options, how) {
  return _picks(userValue).map((p) => nearPickNote(p, matchOption(p, options, how))).filter(Boolean);
}

/** Human-readable "not one of: A, B, C" text for a bad-input error, so the failure names every
 * valid option instead of just rejecting silently. */
function optionsSummary(options) {
  return (Array.isArray(options) ? options : [])
    .filter(Boolean)
    .map((o) => o.label || o.value)
    .filter(Boolean)
    .join(", ");
}

/** The selector to act on for one option. Older recordings gave every radio/checkbox in a group the same
 * shared selector (`input[name="gender"]`), which matches all of them; when another option carries the
 * same selector, point at this one by group name + value instead. */
function optionSelector(option, choice) {
  const sel = String((option && option.selector) || "");
  const opts = Array.isArray(choice && choice.options) ? choice.options : [];
  const shared = sel && opts.some((o) => o && o !== option && o.selector === sel);
  const kind = choice && choice.kind;
  if (!shared || !choice.group_key || option.value == null || (kind !== "radio" && kind !== "checkbox")) return sel;
  const esc = (v) => String(v).replace(/[\\"]/g, "\\$&");
  return `input[type="${kind}"][name="${esc(choice.group_key)}"][value="${esc(option.value)}"]`;
}

module.exports = { normLabel: _norm, isCutLabel, ACT_AT_SCORE, nearScore, matchOption, droppedSymbols, tiedLabels, nearPickNote, nearPickNotes, matchOptions, optionsSummary, optionSelector };
