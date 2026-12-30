"use strict";
// Runs one step through the handler table.

const { countOn } = require("../page/page_eval");
const { HANDLERS } = require("./table");

// Step types run/step.js's executeOneStep intercepts BEFORE ever reaching this dispatcher: agent_span
// and handover are planned pauses with no selector or handler at all, for_each is a loop
// primitive whose body steps re-enter executeOneStep directly. In normal operation `step.type`
// is never one of these by the time executeStep runs — this set only matters if something calls
// executeStep directly, bypassing run/step.js (a test harness, say), where the correct behavior is
// still "do nothing" rather than the throw below.
const PRE_DISPATCH_STEP_TYPES = new Set(["handover", "agent_span", "for_each", "for_each_rows", "outcome_fork", "call_workflow"]);

async function executeStep(page, step, inputs, ctx = {}) {
  const handler = HANDLERS[step.type];
  if (handler) {
    try { await handler(page, step, inputs, ctx); } catch (err) {
      // A recorded choice that is gone from the page is said as that, not as a slow page (T-BUG-15). Only when the
      // wait ran out and the page shows those words nowhere; it may not have acted, so nothing else changes.
      const label = step._picked_label;
      if (label && /Timeout \d+ms exceeded/i.test(String(err && err.message))
        && (await countOn(page.getByText(label, { exact: true })).catch(() => 1)) === 0) {
        throw Object.assign(new Error(`"${label}" is not one of: the choices on the page now`), { badInput: true });
      }
      throw err;
    }
    return;
  }
  if (PRE_DISPATCH_STEP_TYPES.has(step.type)) return;
  // An unrecognized step type used to be silently skipped and reported as a successful step —
  // harmless for a step that's genuinely decorative, but a safety gate (e.g. `handover`)
  // replayed by a runtime older than the pack that authored it would vanish the same way,
  // letting whatever came after it (often the destructive step the gate exists to guard) run
  // unguarded. Fail loud instead.
  throw Object.assign(
    new Error(`Unrecognized step type "${step.type}" — this runtime does not know how to execute it. Update the Conxa runtime.`),
    { unrecognizedStepType: step.type }
  );
}

module.exports = { executeStep, PRE_DISPATCH_STEP_TYPES };
