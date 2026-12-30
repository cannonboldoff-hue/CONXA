"use strict";
// The agent-override selector's uniqueness gate, and whether a page holds lookalikes.

const pageScripts = require("../page_scripts");
const { scoreCandidate, DEFAULT_UNIQUE_MARGIN, DEFAULT_CONFIDENCE_THRESHOLD } = require("../page/resolver");
const { gatherCandidates, bundleFingerprint } = require("../recovery/resolve_adapter");
const { interpolate } = require("../interpolate");
const { asObject, asArray } = require("../step_utils");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { rootCandidates, isFrameNotFound } = require("./roots");
const { entityRoots, isEntityNotFound } = require("./rows");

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

module.exports = { validateOverrideSelector };
