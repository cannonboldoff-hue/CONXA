"use strict";
// Frame roots: walking identity_bundle.frame_chain, and whether that walk failed.

const { interpolate } = require("../interpolate");
const { asObject, asArray } = require("../step_utils");
const { countOn, EVAL_TIMED_OUT } = require("../page/page_eval");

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

module.exports = { rootCandidates, isFrameNotFound };
