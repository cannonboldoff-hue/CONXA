"use strict";
// Names: what a step's element was recorded as, what is asked for now, and when a near name is in doubt.

const { sameName, liveName, placedName, scoreCandidate } = require("../page/resolver");
const { bundleFingerprint } = require("../recovery/resolve_adapter");
const { fingerprintName, stripKeyboardShortcutTail, LABELLED_TAGS, MAX_NAME_CHARS } = require("../page/accessible_name");
const { ACT_AT_SCORE, normLabel } = require("../popups/choice");
const { interpolate } = require("../interpolate");
const { parseDateInput } = require("../page/date_picker");
const { unique, asObject, asArray } = require("../step_utils");
const { isInertBinding, LIVE_TEXT_CHARS } = require("./rows");

// EXEC-28: a landmark search looks at every element of one kind. More than this and the list may be cut off, so a
// winner could have an unseen twin: refused.
const LANDMARK_CAP = 40;
const LANDMARK_NAME_FIELDS = ["aria_label", "alt", "title", "placeholder", "value_label", "inner_text", "label_text", "stable_hash"];

// The kind of element to search for: the recorded ARIA role, else the tag's own role. null when there is none
// to search by (a plain div, a password or file box).
const TAG_ROLES = { a: "link", button: "button", select: "combobox", textarea: "textbox" };
const INPUT_ROLES = {
  "": "textbox", text: "textbox", email: "textbox", tel: "textbox", url: "textbox", search: "searchbox",
  number: "spinbutton", checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button",
};
function landmarkRole(fingerprint) {
  const role = String(fingerprint.role || "").toLowerCase();
  const tag = String(fingerprint.tag || "").toLowerCase();
  if (role && role !== tag && role !== "input" && !TAG_ROLES[role]) return role;
  if (tag === "input" || role === "input") return INPUT_ROLES[String(fingerprint.input_type || "").toLowerCase()] || null;
  return TAG_ROLES[tag] || TAG_ROLES[role] || null;
}

// The recorded element without its name (that is what changed), plus the compiled page landmarks beside it.
function landmarkFingerprint(fp, step) {
  const out = { ...fp };
  // The old name is kept in one field the resolver reads to tell a renamed element from a different one (LFB-021).
  // A caption beside it (label_text) is part of the name only for a form box, or when there is nothing else to go by.
  const own = [fp.aria_label, fp.inner_text, fp.title, fp.alt, fp.placeholder, fp.value_label].filter(Boolean);
  if (!own.length || ["input", "select", "textarea"].includes(String(fp.tag || "").toLowerCase())) own.push(fp.label_text);
  out.recorded_name = own.filter(Boolean).join(" ");
  for (const f of LANDMARK_NAME_FIELDS) delete out[f];
  const anchors = asArray(step.anchors).map(a => String((a && a.text) || "").trim()).filter(Boolean);
  out.anchor_phrases = unique([...asArray(fp.anchor_phrases), ...anchors]);
  return out;
}

// Owner 2026-12-06: an element whose name differs from the recording acts only at ACT_AT_SCORE; below it a person
// chooses. The same name (any score), or no name on either side, is not a difference.
// The words the recording had for the element when its fingerprint gives no accessible name (a row's link recorded as a
// span, a div): the name in its own text / role+name signal, else its short visible text. Without it a position-only
// candidate with other words would pass unchallenged (EZ-62). Never a form box: its text is its options.
function recordedName(step, fp) {
  const own = fingerprintName(fp);
  if (own) return own;
  // A recovery stage searches by other signals and carries the recorded ones (cascade.js::withSignals).
  for (const s of asArray(step._recorded_signals || asObject(step.identity_bundle).signals)) {
    const m = /^(?:internal:)?(?:text="([^"]+)"|role=[a-zA-Z]+\[name="([^"]+)")/.exec(String((s && s.selector) || ""));
    const name = m && (m[1] || m[2]);
    if (name && !name.includes("{{")) return name;
  }
  const text = String(fp.inner_text || "").trim();
  const labelled = LABELLED_TAGS.has(String(fp.tag || "").toLowerCase()) || LABELLED_TAGS.has(String(fp.role || "").toLowerCase());
  // Text too long to be a name still tells two elements apart (owner, 2026-12-24, EZ-101). Not on the first try of a step
  // that reads or types: the long text there is the data it came for (a forecast), and it presses nothing.
  return !labelled && (text.length <= MAX_NAME_CHARS || step._recorded_signals || step.destructive === true
    || (step.type && !LONG_TEXT_IS_DATA.has(step.type))) && !text.includes("{{") ? text : "";
}
const LONG_TEXT_IS_DATA = new Set(["extract", "type", "fill", "scroll"]);

// The words a question about this step's element is asked, and its answer kept, under: long text included, as in the
// recovery stage that asks.
function askedName(step, inputs) {
  const bundle = asObject(step.identity_bundle);
  return recordedName({ ...step, _recorded_signals: asArray(bundle.signals) }, bundleFingerprint(bundle, interpolate, inputs));
}

// A date in words ("January 24, 2027", "24 Jan 2027"). The run's own date may stand where the recorded one was.
const NAMED_DATE_RE = /\b(?:[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?,?\s+\d{4})\b/g;

// The two names are the same once the dates in them are set aside: any date in the recorded name, and in the live name
// only a date this run was given (a "Done" button that says "departing on January 24, 2027", MD-29 review).
function sameButRunDate(recorded, live, inputs, same = sameName) {
  const given = new Set(Object.values(asObject(inputs)).map((v) => {
    const d = parseDateInput(typeof v === "string" ? v : "");
    return d ? `${d.year}-${d.month}-${d.day}` : "";
  }).filter(Boolean));
  if (!given.size) return false;
  let foreign = false;
  const set = (text, runOnly) => String(text).replace(NAMED_DATE_RE, (m) => {
    const d = parseDateInput(m);
    if (!d) return m;
    if (runOnly && !given.has(`${d.year}-${d.month}-${d.day}`)) foreign = true;
    return "\u0000";
  });
  const a = set(recorded, false);
  const b = set(live, true);
  return !foreign && a !== recorded && same(a, b);
}

// The live name is the recorded one cut off before its date: the page has not filled the date in yet ("Done." for "Done.
// Search for one-way flights, departing on January 24, 2027", MD-35). Only a reason to look longer, never to act.
function dateNotYetInName(recorded, live) {
  const head = normLabel(recorded.slice(0, Math.max(0, recorded.search(NAMED_DATE_RE))));
  const now = normLabel(live);
  return head.startsWith(now) && !/[\p{L}\p{N}]/u.test(head[now.length] || "");
}

// The step's row is found by this run's input. Not when the person said "always the same one": that binding does nothing.
function rowFollowsInput(step) {
  const eb = asObject(step.entity_binding);
  return String(eb.identifier || "").includes("{{") && !isInertBinding(eb);
}

// The recorded words a tie question names; none for a row that follows an input, whose words are this run's.
function tieName(step, recordedFp) {
  return rowFollowsInput(step) ? "" : recordedName(step, recordedFp);
}

// This run's value or date in long words moves the place where they were cut, so when the page's words fill the whole
// length the two are compared up to the shorter one.
// shortcut: words that were cut when recorded and now fit whole (a much shorter value) count as different and ask or
// stop; keep the uncut length in the build if that is ever met.
function sameUpToCut(a, b) {
  const n = Math.min(a.length, b.length);
  return n > MAX_NAME_CHARS && sameName(a.slice(0, n), b.slice(0, n));
}
// PG-15: a link that still leads to its recorded address and still shows the same words is the recorded link; a number
// in the unseen part of its name is a live count ("Inbox 6332 unread", later "Inbox 6331 unread", or "Inbox" with none).
// The address must be the one signal that found it, unique when recorded and now: words alone never tell a count from an
// item's number ("Open item 27"), so a button, or a link found any other way, still asks or stops.
function sameLinkOtherCount(step, fp, result, recorded, live) {
  const signal = asObject(result.signalUsed);
  if (step.destructive === true || result.margin !== 1 || signal.unique_at_compile !== true
    || !/^a\[href="(?!#|javascript:)[^"{]*[^"#]"\]$/i.test(String(signal.selector))) return false;
  const shown = normLabel(fp.inner_text);
  if (!shown || /\p{N}/u.test(shown) || shown !== normLabel(result.node.text)) return false;
  // Only a number that is a word of its own, as written: "AB1001" and "INV-1001" are codes.
  if ([recorded, live].some((name) => /\S0|0\S/.test(String(name).replace(/\p{N}[\p{N}.,]*/gu, "0")))) return false;
  const [was, now] = [recorded, live].map((name) => normLabel(name).replace(/\p{N}[\p{N}.,]*/gu, "0"));
  const counted = (name) => name.startsWith(`${shown} `) && /\p{N}/u.test(name);
  return counted(was) ? now === was || now === shown : was === shown && counted(now);
}

function nameDoubt(step, recordedFp, result, inputs) {
  const node = result.node;
  // A row that follows an input (build_follow.py::_follow_searched_row) holds this run's words, never the recorded ones.
  if (rowFollowsInput(step)) return null;
  const recorded = recordedName(step, recordedFp);
  const live = String(liveName(recordedFp, node)).trim();
  if (!recorded || !live) return null;
  // A space at the cut is trimmed, hence the -1. Never for a step that cannot be undone: words may follow the recorded ones.
  const isCut = (text) => text.length >= LIVE_TEXT_CHARS - 1;
  const same = isCut(live) && step.destructive !== true ? sameUpToCut : sameName;
  const templated = String(asObject(asObject(step.identity_bundle).fingerprint).inner_text || "").includes("{{");
  // The live words are read up to LIVE_TEXT_CHARS, so longer recorded ones are compared up to there too.
  if (sameName(stripKeyboardShortcutTail(recorded.slice(0, LIVE_TEXT_CHARS)), live) || (templated && same(recorded, live))
    || sameButRunDate(recorded, live, inputs, isCut(recorded) ? same : sameName)
    || sameLinkOtherCount(step, recordedFp, result, recorded, live)) return null;
  const chosen = step._element_answer || step._saved_element;
  if (chosen && (sameName(chosen, live) || chosen === placedName(recordedFp, node))) {
    if (!step._element_answer) step._element_note = `"${recorded}" is now "${live}", as you chose.`;
    return null;
  }
  // A name found outside the fingerprint is scored as if the fingerprint had carried it, like any recorded name.
  const score = scoreCandidate(node, fingerprintName(recordedFp) ? recordedFp : { ...recordedFp, aria_label: recorded }, true);
  if (score >= ACT_AT_SCORE && step._strict_pick !== true) return null;
  return { recorded, candidates: [{ name: live, score: Number(score.toFixed(2)) }] };
}

// The look-alikes a tie was between (2-3, each named and told apart by its words), closest first; else null.
// Twins with one name are told apart by the section each sits in, when every one has its own (PG-25).
function tieDoubt(recorded, tied) {
  const byWords = tieByWords(recorded, tied);
  if (byWords || !recorded) return byWords;
  const twins = (tied || []).find((t) => t.placed && t.placed.length > 1);
  return twins ? { recorded, candidates: twins.placed, placed: true } : null;
}

function tieByWords(recorded, tied) {
  const seen = new Set();
  const candidates = [];
  for (const t of tied || []) {
    if (t.neverAsk) return null;
    const names = (t.top || []).map((c) => normLabel(String(c.name || "")));
    // Twins with the same name (or an unnamed one) cannot be told apart by a question.
    if (names.some((n) => !n) || new Set(names).size < names.length) return null;
    for (const c of t.top) {
      const name = String(c.name).trim(); // whole, or the person's answer would not match it again
      if (!seen.has(normLabel(name))) { seen.add(normLabel(name)); candidates.push({ name, score: c.score }); }
    }
  }
  if (!recorded || candidates.length < 2 || candidates.length > 3) return null;
  return { recorded, candidates: candidates.sort((a, b) => b.score - a.score) };
}

module.exports = {
  landmarkFingerprint,
  LANDMARK_CAP,
  landmarkRole,
  recordedName,
  nameDoubt,
  dateNotYetInName,
  tieDoubt,
  tieName,
  askedName,
};
