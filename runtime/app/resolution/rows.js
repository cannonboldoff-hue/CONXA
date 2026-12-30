"use strict";
// Entity rows: the row an input names, its place, and a first-row pick that waits for the list to be still.

const pageScripts = require("../page_scripts");
const { interpolate } = require("../interpolate");
const { risky } = require("../popups/fork");
const { appendRecoveryEvent } = require("../recovery/recovery_log");
const { asObject } = require("../step_utils");
const { evalOn, countOn, withDeadline, DEFAULT_EVAL_DEADLINE_MS, EVAL_TIMED_OUT } = require("../page/page_eval");
const { newPin, held } = require("./pins");

// PROD-3 entity binding — narrows already frame-scoped roots to the ONE container holding this
// run's actual record (e.g. the table row containing Invoice #12345), so a same-looking element
// on a different row can never be resolved or recovered onto. Requires an EXACT single match:
// zero or an unresolved identifier fails closed ([]), and more than one match is treated the same
// way as zero — an ambiguous binding is not a binding. Never falls back to the unscoped roots.
async function entityRoots(roots, step, inputs) {
  const eb = asObject(step && step.entity_binding);
  if (eb.container_selector && boundPlace(eb)) return isInertBinding(eb) ? roots : placeRoots(roots, eb);
  if (!eb.container_selector || !eb.identifier) return roots;
  if (isInertBinding(eb)) return roots;
  // The row a person named when several held the value (run/ask_person.js asks): that one, and only as it read then.
  const suggestion = eb.match === "contains" && eb.self_target === true;
  const named = suggestion && step._pick_answer != null ? String(step._pick_answer) : "";
  // "reads": a result's title must be the value and nothing more; a highlighted word inside another title is not it.
  const matcher = named || eb.match === "reads" ? pageScripts.rowsReading : eb.match === "contains" ? pageScripts.rowsContainingValue : pageScripts.rowsHoldingWholeValue;
  const wanted = named || interpolate(String(eb.identifier), inputs).trim();
  // The words typed are always the same, so the row picked while recording is known: of several that hold them, it is the
  // one that reads as it did then ("QA-Pilot Lead" beside 'Search Contacts "QA-Pilot"', PG-22). Never for a run's own value,
  // never on a step that cannot be undone, and only when what was clicked is the row itself: the words of something
  // inside a row do not name the row.
  const clicked = asObject(asObject(step.identity_bundle).fingerprint);
  const isRow = /^(option|menuitem)$/.test(clicked.role || "") && eb.container_selector.endsWith(`[role="${clicked.role}"]`);
  const hints = asObject(step.handler_hints);
  const picked = String(clicked.inner_text || "");
  const own = suggestion && !named && isRow && step.destructive !== true && !hints.suggestion_input && hints.suggestion_after_typed !== true && picked.length < LIVE_TEXT_CHARS - 1 && !`${eb.identifier}${picked}`.includes("{{") ? picked : "";
  if (!wanted) return [];
  const out = [];
  // `absent` is true only when the list of records is on the page and NONE of them is this run's
  // record: a provable "it isn't there", as opposed to an ambiguous match (more than one), a hung
  // count, or a page that hasn't rendered the list. Only that case may be skipped by on_missing.
  let listPresent = false;
  let anyMatch = false;
  let several = false; // more than one row shows it: said as such, never "not found" (WF-7 S2)
  for (const root of roots) {
    if (!root || typeof root.locator !== "function") continue;
    let count = 0;
    let rows = null;
    try {
      const all = root.locator(eb.container_selector);
      // (a locator that can't be counted unfiltered simply never proves the list is there)
      const total = typeof all.count === "function" ? await countOn(all) : EVAL_TIMED_OUT;
      if (total !== EVAL_TIMED_OUT && total > 0) listPresent = true;
      // A row counts only when it shows the value whole (pageScripts.rowsHoldingWholeValue): its own text (a for_each
      // row's identifier), one cell, or one field. Never a substring: with Carol gone, `hasText` "Carol" picked the
      // "Carol Ann" row and the test passed (WF-7).
      const pin = newPin();
      const hits = await withDeadline(() => all.evaluateAll(matcher, { text: wanted, pin }),
        Date.now() + DEFAULT_EVAL_DEADLINE_MS, EVAL_TIMED_OUT);
      if (!Array.isArray(hits)) { anyMatch = true; continue; } // fail closed on a hung look — never guess a match
      count = hits.length;
      if (count === 1) rows = held(root, pin, async (row) => (await row.evaluateAll(matcher, wanted)).length === 1);
      if (count > 0) anyMatch = true;
      if (count > 1 && own) {
        const pinned = newPin();
        const same = await withDeadline(() => all.evaluateAll(pageScripts.rowsReading, { text: own, pin: pinned }),
          Date.now() + DEFAULT_EVAL_DEADLINE_MS, EVAL_TIMED_OUT);
        if (Array.isArray(same) && same.length === 1 && hits.includes(same[0])) {
          count = 1;
          rows = held(root, pinned, async (row) => (await row.evaluateAll(pageScripts.rowsReading, own)).length === 1);
        }
      }
      if (count > 1) several = true;
    } catch (_) { count = 0; anyMatch = true; }
    if (count === 1) out.push(rows);
  }
  // Non-enumerable so the result still compares equal to a plain array of roots.
  Object.defineProperty(out, "absent", { value: out.length === 0 && listPresent && !anyMatch, enumerable: false });
  Object.defineProperty(out, "several", { value: out.length === 0 && several, enumerable: false });
  return out;
}

// A "contains" binding ("the suggestion that shows what was typed") replaces "this exact text" with "whatever matches", so
// it is the person's act: until they said yes (`confirmed`, set only by the pick_match answer) it does nothing and the
// step resolves by its own recorded identity, as it did before the binding existed.
// A place binding ("always the first result", BUILD-101 (7)) is the person's act the same way: their yes only.
function isInertBinding(eb) {
  return (eb.match === "contains" || boundPlace(eb) > 0) && eb.confirmed !== true;
}

// The 1-based place of a row bound by where it sits (entity_binding.position, no identifier), or 0.
function boundPlace(eb) {
  return !eb.identifier && Number.isInteger(eb.position) && eb.position > 0 ? eb.position : 0;
}

// The Nth row of a selector that is exactly one list on the page. The element is then found inside that row by its own
// signals, so uniqueMargin still decides it. Two lists, too few rows or a hung look fail closed ([]), never "absent",
// so on_missing can never skip on it.
async function placeRoots(roots, eb) {
  const place = boundPlace(eb);
  const out = [];
  for (const root of roots) {
    if (!root || typeof root.locator !== "function") continue;
    try {
      const all = root.locator(eb.container_selector);
      const total = await countOn(all);
      const lists = await withDeadline(() => all.evaluateAll(pageScripts.rowListCount),
        Date.now() + DEFAULT_EVAL_DEADLINE_MS, EVAL_TIMED_OUT);
      if (total !== EVAL_TIMED_OUT && total >= place && lists === 1) out.push(all.nth(place - 1));
    } catch (_) { /* fail closed */ }
  }
  return out.length === 1 ? out : [];
}

// The clicked spot of a row taken by its place. A list that is still changing (a search about to redraw it) has no first
// row yet, so the row must read the same twice, and once more when it is pressed; otherwise it is a miss to look again.
// The spot must also show what the recording showed there (`spot_like`): another button on the top row is never pressed.
// shortcut: a list that stays still for longer before it redraws is taken as it stands; wait on its request if that is seen.
const FIRST_ROW_STILL_MS = 400;
async function firstRowSpot(step, eb, row, frames) {
  const read = () => evalOn(row, pageScripts.elementText).catch(() => EVAL_TIMED_OUT);
  const text = await read();
  await new Promise((r) => setTimeout(r, FIRST_ROW_STILL_MS));
  const holds = async () => text !== EVAL_TIMED_OUT && (await read()) === text;
  const spot = eb.spot ? row.locator(eb.spot) : row;
  const { risky: wasRisky, lead, ...shape } = asObject(eb.spot_like);
  const like = Object.entries(shape);
  // The words the press is judged by: its own (`lead`, "Download PDF for"), when all the rest of its name is text the row
  // shows elsewhere. An item called "Change of Transfer Agent" does not make its download a transfer (PG-39).
  const ownWords = (f) => {
    const rest = lead && f.label.startsWith(`${lead} `) ? f.label.slice(lead.length + 1) : "";
    return rest && ` ${f.around} `.includes(` ${rest} `) ? lead : f.label;
  };
  let why = "is not ready";
  const asRecorded = async () => {
    const facts = await evalOn(row, pageScripts.rowSpotFacts, eb.spot || "").catch(() => null);
    if (!facts || facts === EVAL_TIMED_OUT || facts.headings || !like.length || !like.every(([k, v]) => facts[k] === v)) return false;
    // Its words changed into ones that remove, send or pay: a different press, even when the row looks the same.
    if (wasRisky === true || !facts.control || !risky(ownWords(facts))) return true;
    why = "has a button or link there whose name may mean it changes, sends or removes something, which the recorded one did not";
    return false;
  };
  const still = await holds();
  if (still) why = "does not have the part that was clicked";
  const found = still && (await countOn(spot).catch(() => 0)) === 1 && (await asRecorded());
  appendRecoveryEvent({ event: "resolve", outcome: found ? "found" : "miss", signal: "entity_binding.position", ...frames });
  if (!found) throw Object.assign(new Error(`The first row of the list ${why}`), { resolveMiss: true });
  step._still_there = holds;
  return spot;
}

// True only when the step carries an entity binding but narrowing it against the live page
// found no single matching row — i.e. the bound record isn't on the page (removed, filtered out,
// or never existed here), not just "no binding to apply".
function isEntityNotFound(step, roots) {
  const eb = asObject(step && step.entity_binding);
  return !!(eb.container_selector && (eb.identifier || boundPlace(eb))) && !isInertBinding(eb) && roots.length === 0;
}

const LIVE_TEXT_CHARS = 120; // page_scripts.js::extractDescriptor; the build cuts the recorded words at the same length

module.exports = { isInertBinding, LIVE_TEXT_CHARS, entityRoots, isEntityNotFound, boundPlace, firstRowSpot };
