"use strict";
// Typed boxes noted after typing and re-read before a later step relies on them.

const pageScripts = require("../page_scripts");
const { evalOn } = require("../page/page_eval");
const { appendRecoveryEvent } = require("../recovery/recovery_log");
const { interpolate } = require("../interpolate");
const { asArray, asObject } = require("../step_utils");
const { resolveStep } = require("../resolution");
const { stepFailure } = require("./failures");

// BUILD-110 (1): "the box still holds what was typed". The compiler lists, on a step that sends a form, the boxes typed
// on its page since the last send (handler_hints.recheck_typed: step keys). Right after the run types into one, the
// page notes what the box showed; just before the send each box is compared in the page. A box that changed stops the
// run: it is never typed again. `resolve` is the run's own element finder (injected by tests).
async function noteTypedBox(ctx, state, step, page, resolve = resolveStep) {
  const key = step && step.source_step_key;
  if (!key || !ctx.typedRechecks || !ctx.typedRechecks.has(key) || (step.type !== "fill" && step.type !== "type")) return;
  (state.typedBoxes = state.typedBoxes || new Map()).set(key, { step, typed: interpolate(String(step.value ?? ""), state.inputs) });
  try {
    await evalOn(await resolve(page, step, state.inputs), pageScripts.noteTypedBox, undefined, 1500);
  } catch (_) { /* the box is then compared with the typed text alone */ }
}

// Every box any send in this run re-reads, wherever the send sits: top level, a loop body, a branch, a popup option or
// a called workflow.
function typedRecheckKeys(node, out = new Set()) {
  if (!node || typeof node !== "object") return out;
  for (const k of asArray(asObject(node.handler_hints).recheck_typed)) out.add(k);
  for (const v of Object.values(node)) typedRecheckKeys(v, out);
  return out;
}

async function checkTypedBoxes(ctx, state, step, i, page, resolve = resolveStep) {
  for (const key of asArray(asObject(step.handler_hints).recheck_typed)) {
    const box = state.typedBoxes && state.typedBoxes.get(key);
    if (!box) continue; // this run did not type it (a resumed call, a skipped step): nothing to compare with
    let said = null;
    try {
      said = await evalOn(await resolve(page, box.step, state.inputs), pageScripts.typedBoxHolds, box.typed, 1500);
    } catch (_) { said = null; }
    if (said !== "different") continue; // gone or unreadable: can't tell, which never stops a run
    const fp = asObject(asObject(box.step.identity_bundle).fingerprint);
    const name = String(fp.label_text || fp.aria_label || fp.placeholder || "").trim().slice(0, 60);
    ctx.tracker.emit("step_fail", { si: i, fc: "typed_box_changed" });
    appendRecoveryEvent({ event: "typed_box_changed", slug: ctx.slug, step_index: i, box: key });
    throw stepFailure(step, i, Object.assign(
      new Error(`The box no longer holds what was typed${name ? ` (the "${name}" box)` : ""}. The form was not sent, and nothing was typed again.`),
      { fault: true, faultKind: "box_changed" },
    ), null, state.warnings);
  }
  // The send takes them: in a loop, the next row's send compares only with what that row typed.
  for (const key of asArray(asObject(step.handler_hints).recheck_typed)) if (state.typedBoxes) state.typedBoxes.delete(key);
}

module.exports = {
  noteTypedBox,
  typedRecheckKeys,
  checkTypedBoxes,
};
