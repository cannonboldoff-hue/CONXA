"use strict";
// Target/frame resolution seam, extracted from run.js: frame-root walking,
// primary identity-bundle resolution, the pre-action GATE, the agent-override
// uniqueness gate, and the frame-scoped DOM inventory used by failure payloads.
const pageScripts = require("./page_scripts");
const { resolve: resolveSignals, nameWords, sameName, liveName, placedName, scoreCandidate, corroboratingClues, dateHint, notTheDateBox, DEFAULT_UNIQUE_MARGIN, DEFAULT_CONFIDENCE_THRESHOLD } = require("./resolver");
const { gatherCandidates, bundleFingerprint, toLocator } = require("./resolve_adapter");
const { STALE_RE } = require("./recovery");
const { fingerprintName, stripKeyboardShortcutTail, LABELLED_TAGS, MAX_NAME_CHARS } = require("./accessible_name");
const { ACT_AT_SCORE, normLabel } = require("./choice");
const { interpolate } = require("./interpolate");
const { risky } = require("./fork");
const { parseDateInput } = require("./date_picker");
const { appendRecoveryEvent } = require("./recovery_log");
const {
  envNumber,
  VIRTUAL_SCROLL_ENABLED,
  VIRTUAL_SCROLL_MAX_PASSES,
} = require("./run_config");
const { unique, asObject, asArray, looksNumeric } = require("./step_utils");
const { evalOn, countOn, withDeadline, DEFAULT_EVAL_DEADLINE_MS, EVAL_TIMED_OUT } = require("./page_eval");

// Frame roots are driven solely by identity_bundle.frame_chain (durability-ranked signals per
// iframe level). Each frame signal selector is a CSS attribute selector (iframe[name=…] etc.),
// so it feeds frameLocator() directly.
//
// Async because it must actually VERIFY each iframe element exists (root.locator(selector).count())
// before descending into it with frameLocator() — frameLocator() itself is lazy and happily hands
// back a usable-looking FrameLocator for a selector that matches nothing, so relying on it alone
// can never distinguish "the frame is gone/churned to a new identity" from "the frame exists and
// has content" (confirmed: a synthetic test with a frame_chain selector matching no real iframe
// still produced a non-empty roots array before this check was added, since frameLocator()
// construction never fails on its own).
async function rootCandidates(page, step, inputs) {
  const frameChain = asArray(asObject(step && step.identity_bundle).frame_chain);
  if (!frameChain.length) return [page];

  let roots = [page];
  let paths = [[]]; // RT-17b: the frame selectors each root was reached through, for the local run record
  for (const frameSpec of frameChain) {
    const sigs = asArray(frameSpec.signals)
      .filter(s => s && s.selector)
      .sort((a, b) => (b.durability || 0) - (a.durability || 0));
    const next = [];
    const nextPaths = [];
    for (let r = 0; r < roots.length; r++) {
      const root = roots[r];
      if (!root || typeof root.frameLocator !== "function") continue;
      // The signals of one level are other names for the SAME iframe, so one of them is enough: keeping each match
      // made every element in the frame count once per name (4 names, 4 "Create" buttons). One that names exactly
      // one iframe beats an earlier one that names several (frameLocator refuses those).
      let pick = null;
      for (const s of sigs) {
        const selector = interpolate(String(s.selector), inputs);
        let n = 0;
        try { n = await countOn(root.locator(selector)); } catch (_) { n = 0; }
        if (n === EVAL_TIMED_OUT || !(n > 0)) continue;
        if (!pick || n === 1) pick = selector;
        if (n === 1) break;
      }
      if (!pick) continue;
      next.push(root.frameLocator(pick));
      nextPaths.push([...paths[r], pick]);
    }
    roots = next;
    paths = nextPaths;
    if (!roots.length) break;
  }
  roots.frames = paths;

  // A non-empty frame_chain that resolved to zero roots means the containing iframe itself
  // could not be located (e.g. its identifying attribute churned to a new value on reattach).
  // This must NOT silently fall back to the top-level page — a same-selector element there
  // could be wrongly acted on in place of a target that actually lives in a frame we lost
  // track of. Return [] (distinct from the "no frame_chain at all" case above, which correctly
  // returns [page]) so callers can diagnose "frame not found" instead of a generic miss.
  return roots;
}

// True only when the step's own frame_chain exists but rootCandidates() came back empty — i.e.
// the frame lookup itself failed, not just "no frame_chain to resolve" (that returns [page]).
function isFrameNotFound(step, roots) {
  return asArray(asObject(step && step.identity_bundle).frame_chain).length > 0 && roots.length === 0;
}

// Playwright's nth(i) is read again at action time, so a page that adds elements in between moves it onto another one.
// A chosen element is therefore marked inside the evaluate that chooses it and found by that mark (MD-24).
let pinCount = 0;
const newPin = () => `data-conxa-pin-${Date.now().toString(36)}-${++pinCount}`;

// The marked element, with `stillThere()`: exactly one carries the mark and `holds` still says it is the one (the page
// can copy a node, or redraw it with other words).
function held(root, pin, holds) {
  const loc = root.locator(`[${pin}]`);
  loc.stillThere = async () => {
    const look = async () => (await countOn(loc)) === 1 && (!holds || (await holds(loc)));
    return (await withDeadline(look, Date.now() + DEFAULT_EVAL_DEADLINE_MS, false).catch(() => false)) === true;
  };
  return loc;
}

// The one element `found` matches, held by a mark; null when it is gone or has company by now.
async function pinOnly(root, found) {
  const pin = newPin();
  const done = await evalOn(found, pageScripts.pinElement, pin).then((v) => v !== EVAL_TIMED_OUT, () => false);
  return done ? held(root, pin) : null;
}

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
  // The row a person named when several held the value (run.js asks): that one, and only as it read then.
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

// EXEC-38 — the inverse of entityRoots: given a for_each step's row spec, list every row
// matching the container selector (top-level page only — no iframe scoping in this first cut)
// and derive each row's own full text as its identifier. entityRoots later re-locates that exact
// row by that whole text (pageScripts.rowsHoldingWholeValue), so using the row's own full text as its own
// identifier is self-consistent by construction — it always matches itself, and if two rows
// happen to share identical text, entityRoots's existing "exactly one match" gate fails that
// iteration closed rather than guessing, which is the correct non-guessing behavior, not a bug
// to work around here.
//
// Snapshot semantics: call this ONCE, up front — the for_each executor never re-enumerates
// mid-loop. Re-enumerating over a list that mutates as you act on it (a row you just processed
// disappears from a queue view) is how a batch silently skips or double-processes rows.
async function enumerateRows(page, spec, cap) {
  const containerSelector = String((spec && spec.container_selector) || "").trim();
  if (!containerSelector) return [];
  let all = [];
  try {
    all = await page.locator(containerSelector).all();
  } catch (_) {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const row of all) {
    if (out.length >= cap) break;
    let text = "";
    try {
      const t = await evalOn(row, pageScripts.elementText);
      text = t === EVAL_TIMED_OUT ? "" : String(t || "").trim();
    } catch (_) {
      text = "";
    }
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

// EXEC-38 items-source sibling to enumerateRows: a for_each driven by a runtime input
// (`items: "<input_name>"`) instead of a DOM container. `raw` is the named input's current
// value — a comma-separated string (the only shape a plain `text` input can carry) or, for a
// caller that already has one, an array. Trim/drop-empty/de-dup/cap mirror enumerateRows
// exactly, so both sources behave identically to the loop executor and its telemetry.
function splitListInput(raw, cap) {
  let items;
  if (Array.isArray(raw)) {
    items = raw.map((v) => String(v));
  } else if (typeof raw === "string") {
    items = raw.split(",");
  } else {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (out.length >= cap) break;
    const text = item.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

// A rows loop's table: an array of objects (or its JSON text, which is how a form or a schedule hands it over), each
// holding a text value for every declared column. Unlike a list, nothing is dropped or merged: a row the caller wrote
// is a row that runs. A table that is not that shape throws a plain sentence naming the first problem, never a row
// that quietly runs with a blank (an empty {{row.to}} is how a message goes to nobody).
const COLUMN_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_]*$/;
function readTableRows(raw, columns, cap) {
  if (!Array.isArray(columns) || !columns.length || !columns.every((c) => typeof c === "string" && COLUMN_NAME_RE.test(c))
      || new Set(columns).size !== columns.length) {
    throw new Error("This loop's table has no valid column names, so it was not run. Edit the loop's columns.");
  }
  let table = raw;
  if (typeof table === "string") {
    if (!table.trim()) return [];
    try { table = JSON.parse(table); } catch (_) { throw new Error("The table of values for this loop is not a list of rows. Give one row per line, each with its columns."); }
  }
  if (table === undefined || table === null) return [];
  if (!Array.isArray(table)) throw new Error("The table of values for this loop is not a list of rows. Give one row per line, each with its columns.");
  const out = [];
  for (let n = 0; n < table.length; n++) {
    if (out.length >= cap) break;
    const row = table[n];
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`Row ${n + 1} of the table is not a set of values by column (${columns.join(", ")}).`);
    const clean = {};
    for (const c of columns) {
      const v = row[c];
      if (v === undefined || v === null || typeof v === "object" || String(v).trim() === "") {
        throw new Error(`Row ${n + 1} of the table has no value for "${c}", so the loop was not run.`);
      }
      clean[c] = String(v).trim();
    }
    out.push(clean);
  }
  return out;
}

// BUILD-30: a virtualized grid (AG Grid, react-window, TanStack Virtual, ...) only renders the
// rows currently in the scrolled viewport, so a step's target/row can be entirely absent from
// the DOM until scrolled into range — indistinguishable, before this, from genuine breakage.
// Called by resolveStep on either miss path (entity_not_found or a plain resolve_miss); the
// caller re-runs its own lookup afterward and only fails for real if that also comes up empty.
// `scrollState` is one plain object created fresh per withLocator PRIMARY attempt (see
// locators.js) — not module-level state — so nothing here leaks across steps or concurrent runs.
async function maybeScrollForVirtualization(step, frameRoots, scrollState) {
  if (!VIRTUAL_SCROLL_ENABLED || !scrollState || !frameRoots.length) return false;
  if (scrollState.passes >= VIRTUAL_SCROLL_MAX_PASSES) return false;

  const root = frameRoots[0];
  if (!root || typeof root.locator !== "function") return false;

  const hints = asObject(step && step.handler_hints);
  const eb = asObject(step && step.entity_binding);
  // Container resolution order: the compiled hint first, then the entity-binding row container
  // (rescues a skill compiled before this shipped), then (empty selector) the page's own
  // dominant scrollable element — but only for a compiled choice/dropdown-kind control, never
  // for an ordinary step with no virtualization evidence at all. Without this last guard, an
  // unrelated broken selector would also scroll some unrelated part of the page on every
  // retry — this is the regression guard that keeps an unrelated miss's behavior untouched.
  const selector = String(hints.virtualized_container || eb.container_selector || "");
  if (!selector && hints.control_kind !== "choice") return false;

  scrollState.passes += 1;
  // Deadline extension (locators.js) is gated on real compiled evidence, never on the
  // dominant-scrollable guess alone — an ordinary broken selector must not get a longer wait
  // just because some unrelated scrollable element exists on the page.
  if (selector) scrollState.attemptedScroll = true;

  const target = root.locator(selector || ":root").first();
  const script = selector ? pageScripts.scrollVirtualContainerStep : pageScripts.scrollDominantScrollableElement;
  let outcome = null;
  try {
    outcome = await evalOn(target, script, undefined, 500);
  } catch (_) {
    outcome = null;
  }
  if (outcome && outcome.advanced) {
    step._used_virtual_scroll = true;
  }
  return !!(outcome && outcome !== EVAL_TIMED_OUT && outcome.advanced);
}

async function locatorCandidates(page, step, inputs, selector) {
  const resolved = interpolate(selector || "", inputs);
  if (!resolved) return [];
  let roots = await rootCandidates(page, step, inputs);
  roots = await entityRoots(roots, step, inputs);
  // toLocator, not root.locator(): `resolved` may be a role=/text= string (compiled
  // `internal:` grammar, or its unprefixed display form) — those need tolerant
  // accessible-name matching, not Playwright's exact-match selector engine.
  return roots.map((root) => {
    const loc = toLocator(root, resolved);
    if (root && root.stillThere) loc.stillThere = root.stillThere; // the bound row is looked at again before acting
    return loc;
  });
}

// Sentinel selector marking "resolve the step's primary target via identity_bundle.signals".
const PRIMARY = Symbol("primary-target");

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

const LIVE_TEXT_CHARS = 120; // page_scripts.js::extractDescriptor; the build cuts the recorded words at the same length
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

// Resolve the step's primary target through the pure resolver over the live DOM.
// Returns a single Playwright locator for the chosen element, or throws a classified error.
// `scrollState` (optional — see maybeScrollForVirtualization) lets a miss try one scroll pass
// before giving up, for a step whose target may be virtualized out of the DOM.
async function resolveStep(page, step, inputs, scrollState) {
  const bundle = asObject(step.identity_bundle);
  let signals = asArray(bundle.signals).filter(s => s && s.selector);
  if (!signals.length) {
    throw Object.assign(
      new Error("Step has no identity_bundle.signals — pack must be recompiled"),
      { recompileRequired: true },
    );
  }
  const frameRoots = await rootCandidates(page, step, inputs);
  if (isFrameNotFound(step, frameRoots)) {
    throw Object.assign(
      new Error("Containing frame could not be located (identity may have changed)"),
      { frameNotFound: true },
    );
  }
  let roots = await entityRoots(frameRoots, step, inputs);
  step._still_there = null; // set below to what must still hold when the element is acted on (MD-24)
  if (isEntityNotFound(step, roots)) {
    if (await maybeScrollForVirtualization(step, frameRoots, scrollState)) {
      roots = await entityRoots(frameRoots, step, inputs);
    }
    if (isEntityNotFound(step, roots)) {
      const place = boundPlace(asObject(step.entity_binding));
      throw Object.assign(
        new Error(place
          // "Always the Nth one" (a confirmed place binding): there is no record to name, so say what the list showed.
          ? `This step always uses item number ${place} in a list, and the page does not show one list with that many items, so nothing was clicked.`
          : roots.several
            ? "Bound record matches more than one row on the page — refusing to guess which one to act on"
            : "Bound record could not be uniquely located on the page — refusing to act on a different row"),
        { entityNotFound: true, entityAbsent: roots.absent === true, entitySeveral: roots.several === true, ...(place ? { entityPlace: place } : {}) },
      );
    }
  }
  const bound = roots.filter((r) => r && r.stillThere);
  if (bound.length) step._still_there = async () => (await Promise.all(bound.map((r) => r.stillThere()))).every(Boolean);
  // Which iframe(s) the search ran in (RT-17b). shortcut: with several matching frames all are listed, not the
  // winner's own; tag candidates with their root if that ever matters.
  const frames = Array.isArray(frameRoots.frames) && frameRoots.frames.some((p) => p.length) ? { frames: frameRoots.frames } : {};
  // The row IS the element (a suggestion list item): exactly one row held the value (entityRoots fails closed on none or
  // several), so it is not searched for again inside itself. Its own address is not consulted: its words are the data.
  const eb = asObject(step.entity_binding);
  // "Always the first row" (owner, 2026-12-25): the spot that was clicked, in the row on top now, whatever it says.
  if (boundPlace(eb) && !isInertBinding(eb) && (eb.spot || eb.self_target === true) && roots.length === 1) return firstRowSpot(step, eb, roots[0], frames);
  if (eb.self_target === true && !isInertBinding(eb) && eb.container_selector && eb.identifier && roots.length === 1) {
    appendRecoveryEvent({ event: "resolve", outcome: "found", signal: "entity_binding.self_target", unique_margin: DEFAULT_UNIQUE_MARGIN, ...frames });
    return roots[0];
  }
  // "The newest one each time" (owner, 2026-12-13): the recorded name with its version as a pattern. The one link or
  // button that matches is used; none or several fail, never a guess.
  if (step.name_pattern) {
    const name = new RegExp(String(step.name_pattern), "i");
    const hits = [];
    for (const root of roots) {
      for (const role of ["link", "button"]) {
        const found = root.getByRole(role, { name });
        const n = await countOn(found).catch(() => 0);
        if (n === 1) {
          const only = await pinOnly(root, found);
          if (!only) throw Object.assign(new Error("The item found on the page changed before it could be used"), { resolveMiss: true });
          hits.push(only);
        } else for (let i = 0; i < n && hits.length < 3; i++) hits.push(found.nth(i));
      }
    }
    appendRecoveryEvent({ event: "resolve", outcome: hits.length === 1 ? "found" : hits.length ? "ambiguous" : "miss", signal: "name_pattern", ...frames });
    if (hits.length === 1) { step._still_there = hits[0].stillThere || step._still_there; return hits[0]; }
    throw Object.assign(new Error(hits.length ? "Several items on the page have a name like the one recorded" : "No item on the page has a name like the one recorded"),
      hits.length ? { ambiguous: true } : { resolveMiss: true });
  }
  // A value with no identity of its own (only a place, or the value itself) is found by the words beside it, which stay
  // when the value changes (MD-12, MD-14). Exactly one on the page, or nothing: never the recorded place.
  const caption = String(asObject(step.extract).caption || "");
  if (caption) {
    const tag = String(asObject(bundle.fingerprint).tag || "*");
    const hits = [];
    let several = false;
    for (const root of roots) {
      const all = root.locator(`${tag}:visible`);
      const pin = newPin();
      const at = await withDeadline(() => all.evaluateAll(pageScripts.elementsCaptioned, { text: caption, pin }),
        Date.now() + DEFAULT_EVAL_DEADLINE_MS, EVAL_TIMED_OUT).catch(() => []);
      if (Array.isArray(at)) { if (at.length === 1) hits.push(held(root, pin, async (el) => (await el.evaluateAll(pageScripts.elementsCaptioned, caption) || []).length === 1)); else if (at.length) several = true; }
      else if (at === null) several = true; // it cannot be told which value is meant
    }
    if (hits.length > 1) several = true;
    const found = !several && hits.length === 1;
    appendRecoveryEvent({ event: "resolve", outcome: found ? "found" : several ? "ambiguous" : "miss", signal: "caption", ...frames });
    if (found) {
      // A number was recorded and words are there now: the page may still be filling in, so it is a miss to look again.
      // shortcut: not with a `pattern`, which readExtractValue applies before its own number check.
      if (asObject(step.extract).expect === "number" && !asObject(step.extract).pattern) {
        const text = await evalOn(hits[0], pageScripts.elementText).catch(() => "");
        if (text === EVAL_TIMED_OUT || !looksNumeric(text)) {
          throw Object.assign(new Error(`The value beside "${caption}" is not a number, as it was when recorded`), { resolveMiss: true, notANumber: true });
        }
      }
      step._still_there = hits[0].stillThere;
      return hits[0];
    }
    throw Object.assign(new Error(several
      ? `More than one value on the page sits beside "${caption}"`
      : `No value on the page sits beside "${caption}"`), several ? { ambiguous: true } : { resolveMiss: true });
  }
  const landmark = step._landmark_recovery === true;
  const recordedFp = bundleFingerprint(bundle, interpolate, inputs);
  const fp = landmark ? landmarkFingerprint(recordedFp, step) : recordedFp;
  const cap = landmark ? LANDMARK_CAP + 1 : undefined;
  const resolveOpts = { recorded: recordedFp, irreversible: step.destructive === true, ...(landmark ? { requireCorroboration: true } : {}),
    ...(step._element_answer || step._saved_element ? { chosenName: step._element_answer || step._saved_element } : {}) };
  // Inside the bound row, a recorded absolute XPath is read from that row (BUILD-117 (3)).
  if (roots !== frameRoots) signals = await rowRelativeSignals(roots, signals);
  // The row the run's input names is on the page: a miss below is about the element, never the input (Studio's card).
  const rowFound = roots !== frameRoots && !!eb.identifier && roots.length > 0;
  // A click, double click, right click or hover can only have been aimed at an element that takes pointer events: one the
  // page switched them off for (a placeholder drawn over a text box) is never the recorded target, and clicking it would
  // be "covered" by the element beneath it. The next signal finds the real one.
  const pointed = (m) => (["click", "repeat_click", "dblclick", "right_click", "hover"].includes(step.type)
    ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.filter((d) => !d.noPointer)])) : m);
  let map = pointed(await gatherCandidates(roots, signals, interpolate, inputs, cap));
  const tooMany = () => landmark && signals.some(s => (map[s.selector] || []).length > LANDMARK_CAP);
  // On a page full of links (MD-44) only the ones that keep a word of the old name are looked at: the resolver takes no
  // other for the renamed one anyway (resolver.js::slightRename). A nameless element has no word to go by.
  const words = tooMany() ? [...nameWords(fp.recorded_name)] : [];
  if (words.length) {
    signals = [{ engine: "css", selector: `role=${landmarkRole(asObject(bundle.fingerprint))}[name=/${words.join("|")}/i]`, durability: 0.5 }];
    map = pointed(await gatherCandidates(roots, signals, interpolate, inputs, cap));
  }
  if (tooMany()) {
    throw Object.assign(new Error("Too many elements of this kind to tell the renamed one apart"), { landmarkRefused: true });
  }
  let result = resolveSignals(signals, fp, { queryAll: sel => map[sel] || [] }, resolveOpts);
  if (!(result && result.node && result.node._loc) && !(result && result.ambiguous)) {
    if (await maybeScrollForVirtualization(step, frameRoots, scrollState)) {
      map = pointed(await gatherCandidates(roots, signals, interpolate, inputs, cap));
      result = resolveSignals(signals, fp, { queryAll: sel => map[sel] || [] }, resolveOpts);
    }
  }
  // What the resolver weighed stays on this computer (RT-17): the winner's score and its margin over the
  // runner-up, or the tied candidates, never page text beyond a short element name.
  appendRecoveryEvent({
    event: "resolve",
    outcome: result && result.node ? "found" : result && result.ambiguous ? "ambiguous" : "miss",
    ...(result && result.node ? { score: Number(result.score.toFixed(2)), margin: Number(result.margin.toFixed(2)), signal: result.signalUsed && result.signalUsed.selector } : {}),
    unique_margin: DEFAULT_UNIQUE_MARGIN,
    ...(result && result.tied ? { tied: result.tied.map(({ placed, ...t }) => t) } : {}),
    signals: signals.map(s => ({ selector: s.selector, matches: (map[s.selector] || []).length })),
    ...frames,
  });
  // The person already said what this element is called now: every step on it looks for that name, also one whose
  // recorded signals all carried the old name (T-BUG-12). Same kind, exactly that name, exactly one, or nothing.
  const chosenName = step._element_answer || step._saved_element;
  const role = landmark && chosenName && !(result && result.node && result.node._loc) ? landmarkRole(asObject(bundle.fingerprint)) : null;
  if (role) {
    const hits = [];
    for (const root of roots) {
      const found = root.getByRole(role, { name: chosenName, exact: true });
      const n = await countOn(found).catch(() => 0);
      if (n === 1) {
        const only = await pinOnly(root, found);
        if (!only) throw Object.assign(new Error("The item found on the page changed before it could be used"), { resolveMiss: true });
        hits.push(only);
      } else for (let i = 0; i < n && hits.length < 2; i++) hits.push(found.nth(i));
    }
    if (hits.length === 1) {
      appendRecoveryEvent({ event: "resolve", outcome: "found", signal: "person_named", ...frames });
      if (!step._element_answer) step._element_note = `"${recordedName(step, recordedFp)}" is now "${chosenName}", as you chose.`;
      step._still_there = hits[0].stillThere || step._still_there;
      return hits[0];
    }
  }
  if (result && result.node && result.node._loc) {
    // The site asks for dates in another order now (a setting of the whole site): the recorded way of writing one would
    // swap the day and the month, so nobody is asked and nothing is typed (PG-60).
    const [was, now] = [dateHint(recordedFp.placeholder), dateHint(result.node.placeholder)];
    if (was && now && was !== now && (["type", "fill", "date_pick"].includes(step.type) || fingerprintName(recordedFp) === recordedFp.placeholder)) {
      throw Object.assign(new Error(`The date box${recordedFp.label_text ? ` "${recordedFp.label_text}"` : ""} now asks for "${result.node.placeholder}"; it was "${recordedFp.placeholder}" when this was recorded. `
        + "The day and month could be swapped, so no date was typed. Record this workflow again."), { badInput: true });
    }
    const doubt = nameDoubt(step, recordedFp, result, inputs);
    if (doubt && notTheDateBox(recordedFp, result.node)) {
      throw Object.assign(new Error("The date box is not on the page (resolve miss)"), { resolveMiss: true });
    }
    if (doubt) {
      step._doubt = doubt; // a recovery stage acts on a copy of the step: cascade.js hands this back
      throw Object.assign(new Error(`"${doubt.recorded}" is not on the page; the closest is "${doubt.candidates[0].name}"`),
        { elementDoubt: true, doubt, dateNotYet: dateNotYetInName(doubt.recorded, doubt.candidates[0].name) });
    }
    delete step._doubt; // an earlier look's doubt is answered: a later failure of this step is not about its name
    if (landmark) step._landmark_clues = corroboratingClues(result.node, fp);
    return result.node._loc;
  }
  // The primary attempt already waited for the page: a landmark search with no single winner ends at once.
  if (landmark) {
    const doubt = result && result.ambiguous ? tieDoubt(tieName(step, recordedFp), result.tied) : null;
    if (doubt) step._doubt = doubt;
    throw Object.assign(new Error("No single element matches the recorded surroundings"), { landmarkRefused: true });
  }
  // How many elements each signal found: tells "matched nothing" from "matched several" on a miss too.
  const signalCounts = signals.map(s => ({ selector: s.selector, matches: (map[s.selector] || []).length }));
  if (result && result.ambiguous) {
    const why = (result.tied || []).map(t =>
      `${t.selector} → ${t.matches} matches, margin ${t.margin} (need ${DEFAULT_UNIQUE_MARGIN}): ` +
      t.top.map(c => `${c.role || "?"} "${String(c.name || "").slice(0, 40)}" ${c.score}`).join(" | ")).join("; ");
    // The names the tie was between, as data (max 3, no scores): Studio tells the person which ones.
    const seenCand = new Set();
    const ambiguousCandidates = [];
    for (const t of result.tied || []) {
      for (const c of t.top || []) {
        const name = String(c.name || "").trim().slice(0, 40);
        const key = `${c.role || ""}|${name}`;
        if (!name || seenCand.has(key) || ambiguousCandidates.length >= 3) continue;
        seenCand.add(key);
        ambiguousCandidates.push({ role: c.role || "", name });
      }
    }
    // The recorded words as nameDoubt reads them: a <label> option has no accessible name, only its text (MD-33).
    const doubt = tieDoubt(tieName(step, recordedFp), result.tied);
    if (doubt) step._doubt = doubt;
    throw Object.assign(
      new Error(`Ambiguous element resolution (no signal cleared uniqueness gate)${why ? ` [${why}]` : ""}`),
      { ambiguous: true, signalCounts, ambiguousCandidates, ...(rowFound ? { rowFound } : {}) },
    );
  }
  // A step that looks for what the run was asked for says so: "nothing matched zzqxv", not "wasn't found" (T-UX-26).
  const asked = /\{\{(\w+)\}\}/.exec(JSON.stringify([bundle.signals, bundle.fingerprint]));
  const value = asked ? String((inputs || {})[asked[1]] ?? "").trim() : "";
  throw Object.assign(new Error(`Element not found (resolve miss)${value ? ` [nothing matched "${value.slice(0, 60)}"]` : ""}`), { resolveMiss: true, signalCounts, ...(rowFound ? { rowFound } : {}) });
}

// A recorded absolute XPath (/html[1]/body[1]/table[1]/tbody[1]/tr[1]/td[2]) names the recorded row by its place. Read
// from inside the bound row Playwright makes it ./html[1]/... and it finds nothing, so a step bound to a row by an
// input missed whenever that row was not the recorded one (BUILD-117 (3)). The part below the row is read from the row
// (./td[2]), only when the path passes through an element of the row's own tag at the row's own depth; otherwise the
// signal is left as it was. shortcut: one bound row only (one frame); several frames keep the absolute path.
const isAbsoluteXpath = (s) => s.engine === "xpath" && /^(xpath=)?\/[^/]/.test(String(s.selector));
async function rowRelativeSignals(rows, signals) {
  if (rows.length !== 1 || !signals.some(isAbsoluteXpath)) return signals;
  let at = null;
  try { at = await evalOn(rows[0], pageScripts.elementDepth); } catch (_) { at = null; }
  if (!at || at === EVAL_TIMED_OUT) return signals;
  return signals.map((s) => {
    if (!isAbsoluteXpath(s)) return s;
    const parts = String(s.selector).replace(/^xpath=/, "").split("/").slice(1);
    const own = parts[at.depth - 1];
    if (!own || own.replace(/\[\d+\]$/, "").toLowerCase() !== at.tag) return s;
    const below = parts.slice(at.depth);
    return { ...s, selector: below.length ? `./${below.join("/")}` : "." };
  });
}

const GATE_ENABLED = process.env.CONXA_GATE !== "0";
const GATE_BUDGET_MS = envNumber("CONXA_GATE_BUDGET_MS", 600);

function isFileInputStep(step) {
  const s = asObject(step);
  const kind = String(s.type || "").toLowerCase();
  if (kind === "upload" || kind === "upload_intent") return true;
  const fp = asObject(asObject(s.identity_bundle).fingerprint);
  return String(fp.input_type || "").toLowerCase() === "file";
}

// Hover the nearest visible ancestors of a hidden element, one after another, until it shows. True when it did.
async function revealByHover(loc, budget) {
  try {
    const attached = await loc.waitFor({ state: "attached", timeout: 300 }).then(() => true, () => false);
    if (!attached) return false;
    const points = await evalOn(loc, pageScripts.revealHoverPoints, undefined, 1500);
    if (!Array.isArray(points) || !points.length) return false;
    const page = loc.page();
    for (const p of points) {
      await page.mouse.move(p.x, p.y);
      const shown = await loc.waitFor({ state: "visible", timeout: Math.min(budget, 900) }).then(() => true, () => false);
      if (shown) return true;
    }
  } catch (_) { /* a reveal that cannot be tried is just the original failure */ }
  return false;
}

// Phase 8: pre-action GATE — confirm the element is attached, visible, RAF-stable, and enabled
// before acting. Budget is confidence-adaptive (a high-confidence step gets a shorter wait).
// Best-effort: gate failures throw so the caller can try the next candidate / recovery.
async function gateLocator(loc, step) {
  if (!GATE_ENABLED) return;
  const conf = Number(asObject(step).confidence);
  const budget = Number.isFinite(conf) && conf >= 0.85
    ? Math.round(GATE_BUDGET_MS / 2)
    : GATE_BUDGET_MS;

  // Hidden <input type=file> is never visible (Drive keeps one at 0×0). Playwright's
  // setInputFiles is designed for that. Waiting for "visible" is a guaranteed miss.
  if (isFileInputStep(step)) {
    await loc.waitFor({ state: "attached", timeout: budget });
    return;
  }

  try {
    await loc.waitFor({ state: "visible", timeout: budget });
  } catch (err) {
    // Hidden until something is hovered (a menu item, a row's action buttons). The recording carries a hover only when
    // hover capture was on, so a replay can arrive here with nothing to reveal the target: do what a person does.
    if (!(await revealByHover(loc, budget))) throw err;
  }

  // RAF-stable: bounding box must be unchanged across two animation frames. EXEC-29 Guard A:
  // routed through evalOn/withDeadline rather than a bare loc.evaluate() — this call sits on
  // the hot path of every gated action, so a renderer stuck behind a native dialog (or any
  // other reason the page's JS thread stops responding) must surface as "not stable yet"
  // within GATE_BUDGET_MS, not hang the gate — and by extension the whole run — indefinitely.
  try {
    const stable = await evalOn(loc, pageScripts.rafStable, undefined, budget);
    if (!stable || stable === EVAL_TIMED_OUT) {
      await loc.waitFor({ state: "visible", timeout: budget }); // settle once more
    }
  } catch (_) {
    // evaluate may fail on detach — let the action path surface the real error.
  }

  // Enabled: reject disabled / aria-disabled controls.
  try {
    const disabled = await evalOn(loc, pageScripts.isDisabled, undefined, budget);
    if (disabled === EVAL_TIMED_OUT) return; // couldn't tell — don't block the action on it
    if (disabled) throw new Error("Element is disabled");
  } catch (err) {
    const msg = String((err && err.message) || "");
    // A detach here means the element vanished between the RAF-stability check and
    // this one — the caller must see that, not proceed to act on a stale locator.
    if (err && (/disabled/i.test(msg) || STALE_RE.test(msg.toLowerCase()))) throw err;
  }
}

// The override gate deliberately reuses resolver.js's exact default margin/threshold
// values (now imported, not locally copied — a silent drift between the two would
// loosen the "never pick candidate[0]" invariant on one edge but not the other).
// The semantics differ (single ad-hoc selector vs resolve()'s signal walk), only
// the numbers are shared.
const OVERRIDE_UNIQUE_MARGIN = DEFAULT_UNIQUE_MARGIN;
const OVERRIDE_CONFIDENCE_THRESHOLD = DEFAULT_CONFIDENCE_THRESHOLD;

// Validates an agent-supplied recovery selector (`step._explicit_selector` + `_agent_override`)
// against the step's recorded fingerprint before it is allowed to act. Extends the "resolver
// never blindly picks candidate[0]" invariant (resolver.js) to the Tier 3/4 closing edge —
// without this, a multi-match override selector silently acted on whatever `.first()` returned.
async function validateOverrideSelector(page, step, inputs) {
  const selector = interpolate(step._explicit_selector || "", inputs);
  if (!selector) return { valid: false, reason: "missing-selector", candidates: [] };

  const frameRoots = await rootCandidates(page, step, inputs);
  if (isFrameNotFound(step, frameRoots)) {
    // Distinct from "no-match": the agent's selector was never even tried, because the
    // containing frame itself couldn't be located — telling the agent "no element matched"
    // here would be misleading (it would keep proposing element selectors forever, when the
    // real problem is the frame is gone/changed identity).
    return { valid: false, reason: "frame-not-found", candidates: [] };
  }
  // A step bound to a row is fixed inside that row only: the agent never picks a look-alike in another row, and a row
  // that is missing or shown twice is refused here as it is on the primary path (WF-7).
  const roots = await entityRoots(frameRoots, step, inputs);
  if (isEntityNotFound(step, roots)) return { valid: false, reason: "entity-not-found", candidates: [] };

  const descriptors = [];
  for (const root of roots) {
    let all;
    try { all = await root.locator(selector).all(); } catch (_) { continue; }
    for (const item of all) {
      let d;
      try { d = await evalOn(item, pageScripts.extractDescriptor); } catch (_) { continue; }
      if (!d || d === EVAL_TIMED_OUT) continue;
      d._loc = item;
      descriptors.push(d);
    }
  }

  if (!descriptors.length) return { valid: false, reason: "no-match", candidates: [] };

  const fp = bundleFingerprint(asObject(step.identity_bundle), interpolate, inputs);
  let chosen = null;
  if (descriptors.length === 1) {
    chosen = { d: descriptors[0], s: scoreCandidate(descriptors[0], fp) };
  } else {
    const scored = descriptors
      .map(d => ({ d, s: scoreCandidate(d, fp) }))
      .sort((a, b) => b.s - a.s);
    const margin = scored[0].s - (scored[1] ? scored[1].s : 0);
    if (margin >= OVERRIDE_UNIQUE_MARGIN && scored[0].s >= OVERRIDE_CONFIDENCE_THRESHOLD) chosen = scored[0];
  }
  if (chosen) {
    // An agent selector narrow enough to match one element (`>> nth=2`, a row path, a numbered candidate) still
    // only names a position when the recording cannot tell that element from another one on the page: the third of
    // five identical Edit buttons. That is the choice the resolver refuses (uniqueMargin), so the agent cannot make it.
    if (await hasLookalikes(roots, step, inputs, fp, chosen.s)) return { valid: false, reason: "lookalike", candidates: [] };
    return { valid: true, loc: chosen.d._loc };
  }
  return {
    valid: false,
    reason: "ambiguous",
    candidates: descriptors.slice(0, 20).map(d => ({ role: d.role, name: d.name, text: d.text, testid: d.testid })),
  };
}

// True when the step's own recorded signals find two or more elements that score within the uniqueness margin of
// `score`: the recording cannot say which of them it meant. Per signal, so one element found by two signals counts once.
async function hasLookalikes(roots, step, inputs, fp, score) {
  const signals = asArray(asObject(step && step.identity_bundle).signals).filter(s => s && s.selector);
  if (!signals.length) return false;
  const map = await gatherCandidates(roots, signals, interpolate, inputs);
  return signals.some(sig => (map[sig.selector] || [])
    .filter(d => scoreCandidate(d, fp) > score - OVERRIDE_UNIQUE_MARGIN).length >= 2);
}

const FRAME_INVENTORY_CAP = 50;
const FRAME_INVENTORY_PER_ROOT_CAP = 25;

// Frame-scoped counterpart of pageScripts.domInventory() — for a step whose target lives inside
// an iframe, document.querySelectorAll (what domInventory runs) cannot see into it at all, so
// the Tier 3+ agent's "ground truth" inventory would silently omit everything in that frame.
// Gathers the same kind of interactive-element summary, scoped to the step's own resolved frame
// chain, using the same Locator-based pattern resolve_adapter.js already uses for candidate
// gathering (root.locator(...).all() + per-item .evaluate()) — FrameLocator has no direct
// raw-Frame conversion, so this is the correct mechanism, not a workaround.
// Returns null when the step has no frame_chain (nothing extra to gather) or the frame couldn't
// be located at all (a distinct "frame not found" condition surfaced separately — see
// isFrameNotFound/frameNotFound — not silently reported as an empty inventory).
async function frameScopedInventory(page, step, inputs) {
  const frameChain = asArray(asObject(step && step.identity_bundle).frame_chain);
  if (!frameChain.length) return null;

  const roots = await rootCandidates(page, step, inputs);
  if (!roots.length) return null;

  const seen = new Set();
  const out = [];
  for (const root of roots) {
    if (out.length >= FRAME_INVENTORY_CAP) break;
    let items;
    try { items = await root.locator(pageScripts.INVENTORY_SELECTOR).all(); } catch (_) { continue; }
    for (const item of items.slice(0, FRAME_INVENTORY_PER_ROOT_CAP)) {
      if (out.length >= FRAME_INVENTORY_CAP) break;
      let entry;
      try { entry = await evalOn(item, pageScripts.inventoryEntryForElement); } catch (_) { continue; }
      if (!entry || entry === EVAL_TIMED_OUT) continue;
      const key = `${entry.tag}|${entry.type || ""}|${entry.text || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
  }
  return out;
}

// Capture the interactive-element inventory at the exact moment of step failure, before the
// T1/T2 recovery cascade runs (~12 s). Transient elements like open dropdown menus auto-close
// during the cascade, leaving _buildFailureResponse with an empty DOM scan. Storing the snapshot
// on the error object lets _buildFailureResponse prefer it over a stale post-cascade query.
// Merges in the frame-scoped inventory (tagged in_frame: true) when the step targets an iframe.
async function captureEarlyDomSnapshot(page, step, inputs) {
  let top;
  try {
    top = await evalOn(page, pageScripts.domInventory);
  } catch (_) {
    return null;
  }
  if (top === EVAL_TIMED_OUT || !Array.isArray(top)) return null;
  let frameEntries = null;
  try { frameEntries = await frameScopedInventory(page, step, inputs); } catch (_) { frameEntries = null; }
  if (Array.isArray(frameEntries) && frameEntries.length) {
    return [...top, ...frameEntries.map(e => ({ ...e, in_frame: true }))];
  }
  return top;
}

module.exports = {
  PRIMARY,
  unique,
  asObject,
  asArray,
  rootCandidates,
  isFrameNotFound,
  entityRoots,
  isEntityNotFound,
  enumerateRows,
  splitListInput,
  readTableRows,
  maybeScrollForVirtualization,
  pinOnly,
  locatorCandidates,
  resolveStep,
  askedName,
  landmarkRole,
  gateLocator,
  isFileInputStep,
  validateOverrideSelector,
  frameScopedInventory,
  captureEarlyDomSnapshot,
};
