"use strict";
// Resolving one step's target from its identity bundle, with virtual-list scrolling.

const pageScripts = require("../page_scripts");
const { resolve: resolveSignals, nameWords, corroboratingClues, dateHint, notTheDateBox, DEFAULT_UNIQUE_MARGIN } = require("../page/resolver");
const { gatherCandidates, bundleFingerprint, toLocator } = require("../recovery/resolve_adapter");
const { fingerprintName } = require("../page/accessible_name");
const { interpolate } = require("../interpolate");
const { appendRecoveryEvent } = require("../recovery/recovery_log");
const { VIRTUAL_SCROLL_ENABLED, VIRTUAL_SCROLL_MAX_PASSES } = require("../run_config");
const { asObject, asArray, looksNumeric } = require("../step_utils");
const { evalOn, countOn, withDeadline, DEFAULT_EVAL_DEADLINE_MS, EVAL_TIMED_OUT } = require("../page/page_eval");
const { rootCandidates, isFrameNotFound } = require("./roots");
const { pinOnly, newPin, held } = require("./pins");
const { entityRoots, isEntityNotFound, boundPlace, isInertBinding, firstRowSpot } = require("./rows");
const {
  landmarkFingerprint,
  LANDMARK_CAP,
  landmarkRole,
  recordedName,
  nameDoubt,
  dateNotYetInName,
  tieDoubt,
  tieName,
} = require("./names");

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

module.exports = { PRIMARY, maybeScrollForVirtualization, locatorCandidates, resolveStep };
