"use strict";
// Plain warnings a step adds to the run's notes.

const { asObject } = require("../step_utils");

// True when a read returned exactly the words of the heading it was recorded on, and is named after them.
function readOnlyTitle(step, name, value) {
  if (asObject(step.extract).heading_ok === true) return false; // the person said the heading is the value they want (BUG-31)
  const fp = asObject(asObject(step.identity_bundle).fingerprint);
  const got = String(value);
  const slug = got.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/, "");
  return /^(h[1-6]|b|strong|th|caption|legend|dt)$/i.test(fp.tag || "") && got.includes(" ")
    && got === fp.inner_text && slug === name.replace(/_\d+$/, "");
}

// A list that reads under half the rows the recording saw is said, not failed: the page may have changed, and the run
// must not say "finished" with a short list in silence (EZ-51). `spec.recorded_rows` is set by the compiler.
function noteShortRead(ctx, spec, value) {
  const recorded = Number(spec.recorded_rows) || 0;
  const got = Array.isArray(value) ? value.length : 0;
  if (recorded > 0 && got * 2 < recorded) noteRun(ctx, `A list read ${got} row${got === 1 ? "" : "s"}, but ${recorded} were recorded. Check the list on the page.`);
}

// One plain warning in the run's notes (shown with the run result), added once.
function noteRun(ctx, note) {
  if (!ctx || !ctx.runKeep || ctx.runKeep.warnings.includes(note)) return;
  ctx.runKeep.warnings.push(note);
}

module.exports = { noteRun, noteShortRead, readOnlyTitle };
