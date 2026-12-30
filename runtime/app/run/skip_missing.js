"use strict";
// Skipping a click whose element is not on the page, only after a person said yes.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const stepSkipMemory = require("../popups/step_skip_memory");
const learnedSteps = require("../popups/learned_steps");
const { fingerprintName } = require("../page/accessible_name");
const { asObject } = require("../step_utils");
const { resolveStep } = require("../resolution");
const { stepKeyOf } = require("./step_info");
const { mayAskPerson } = require("./ask_person");

function skipMissingStep(ctx, state, step, i, why = "") {
  state.skippedByInput.push({ index: i, intent: step.intent || "", input: why ? "name changed on the page" : "not on the page" });
  state.warnings.push(`Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} was skipped: ${why || "it isn't on the page"}.`);
  if (ctx.onPhase) ctx.onPhase(`step_${i}_skipped_missing`, { step: i });
}

// A click whose button is not there (a banner that does not always show), when the next step's own element is on the
// page. A step the author said may be missing, or a person already said to skip, is skipped, a scheduled run too; otherwise a watched run asks, and every
// other run fails as before. Never a step that cannot be undone, never in a loop or a dry run (owner, 2026-12-11).
// Returns true when the step was skipped; throws the pause when it asks.
async function missingStepSkipped(ctx, state, step, page, i, next) {
  const entry = await skippableStep(ctx, state, step, page, i, next);
  if (!entry) return false;
  if (step.may_be_missing === true || stepSkipMemory.has(ctx.stepSkips, entry)) {
    skipMissingStep(ctx, state, step, i);
    return true;
  }
  if (!mayAskPerson(ctx, state, step)) return false;
  if (learnedSteps.forStep(ctx.learned, stepKeyOf(step, i))) return false; // the person already showed what to do instead
  ctx.tracker.emit("fork_paused", { si: i, st: "skip", src: "missing" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "pause", reason: "step_missing", source: "missing" });
  throw Object.assign(new Error("fork_pause"), {
    forkPause: true,
    stepIndex: i,
    step,
    page,
    stateBaseline: null,
    info: {
      title: "This isn't on the page",
      text: `Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} uses "${entry.name}", which isn't on the page. The next step can go ahead without it.

Your answer is kept for this workflow and used next time.`,
      reason: "step_missing",
      suggested: null,
      unknown: false,
      skipStep: entry,
      stepIntent: step.intent || step.type || "",
      choices: [{ id: "skip", label: "Skip it and go on", role: "normal" },
        { id: fork.STOP_CHOICE, label: "Stop the run", role: "stop" }],
    },
  });
}

// What a "skip it" would be kept under, or null when this step may not be skipped (the rules above).
async function skippableStep(ctx, state, step, page, i, next) {
  if (step.type !== "click" || step.destructive === true || ctx.dryRun || state.loopDepth > 0 || state.forkDepth > 0) return null;
  // The recorded name as recorded, never with a typed value filled in: it is kept, and sent to the admin.
  const entry = { step_key: String(step.source_step_key || i), name: String(fingerprintName(asObject(asObject(step.identity_bundle).fingerprint)) || "").slice(0, 200) };
  if (!entry.name || !next || !next.identity_bundle || (next.tab && next.tab.id) !== (step.tab && step.tab.id)) return null;
  const nextIsThere = await resolveStep(page, next, state.inputs)
    .then(async (found) => !!found && await found.first().isVisible())
    .catch(() => false);
  return nextIsThere ? entry : null;
}

// The button is there under another name: a panel's one button, "Close helper", reads "Open helper" once the panel is
// closed (PG-27). The step may be done already, so the question about it also offers to skip it, under the same rules.
async function maySkipChanged(ctx, state, step, page, next) {
  return mayAskPerson(ctx, state, step) && !!(await skippableStep(ctx, state, step, page, 0, next));
}

module.exports = {
  skipMissingStep,
  missingStepSkipped,
  maySkipChanged,
};
