"use strict";
// What ends a failed step before recovery: an app fault, a missing option, part done, a late file, data sent.

const { appendRecoveryEvent } = require("../../recovery/recovery_log");
const { faultMessage } = require("../../proof/fault_classify");
const { RECHECK_CAP_MS } = require("../../run_config");
const { verifyStep } = require("../../proof/assertions");
const { stepFailure, unconfirmedStop } = require("../failures");
const { detectFault } = require("../faults");
const { confirmCompleted } = require("../completion_gate");
const { proveStep } = require("../prove");
const { askWhichOption } = require("../ask_person");
const { DONE, stepDone } = require("./done");

async function judgeFailure(s) {
  const { ctx, state, i, step, stepStartedAt, page, preShot, stateBaseline, completion, nextStep, openedTab, primaryErr, mayHaveActed } = s;
  // EXEC-49 — the app itself says it cannot go on as asked (expired sign-in, no access, offline,
  // rate limit, duplicate data, a rejected form, a record that is gone). Re-finding the element
  // cannot fix that and an agent round would only spend tokens, so stop here with a typed reason.
  // Runs only for a step that already failed, after settle so a transient "Saving..." alert is gone.
  const fault = await detectFault(ctx, page, step, { mayHaveActed, sinceMs: stepStartedAt, nextStep, notebook: completion.notebook, inputs: state.inputs });
  if (fault) {
    ctx.tracker.emit("step_fail", { si: i, fc: `fault_${fault.kind}` });
    appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: fault.kind, source: fault.source });
    throw stepFailure(step, i, Object.assign(new Error(faultMessage(fault)), { fault: true, faultKind: fault.kind }), preShot, state.warnings);
  }

  // The open list no longer has the recorded choice, but has near ones (MD-48). Here and not sooner: a slow list had its
  // second look in settle.js. No recovery stage can choose, so the person is asked, or the run stops.
  if (primaryErr.optionMissing && primaryErr.tiedLabels) {
    askWhichOption(ctx, state, step, page, i, primaryErr);
    ctx.tracker.emit("step_fail", { si: i, fc: "pick_ambiguous" });
    throw stepFailure(step, i, Object.assign(primaryErr, { badInput: true }), preShot, state.warnings);
  }

  // Some presses of a "press it N times" step were made: doing the step again would start the count over, and no check can
  // tell how many counted.
  if (primaryErr.partlyDone) throw unconfirmedStop(ctx, state, step, i, preShot, " It was pressed some of the times it should be.");

  // The press ran into its own time limit after it was sent (a busy page answers late), and the file the recording saw
  // come straight from it is here (fileStepAfter: none was waiting before): it worked (PG-29). Never a press the page
  // said went to something else.
  if (mayHaveActed && !primaryErr.verifyFail && !primaryErr.clickNotReceived && completion.notebook && completion.notebook.fileStep && ctx.downloadQueue.length) {
    const verdict = await verifyStep(page, step, state.inputs, stateBaseline, ctx.dialogQueue, { capMs: RECHECK_CAP_MS, openedTab }).catch(() => null);
    if (verdict && verdict.pass) { // a check the step must meet still counts
      const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
      await proveStep(ctx, state, step, i, { verify: verdict, gate: gateV, preShot, notebook: completion.notebook });
      ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_compiled_settled" });
      stepDone(state, step, page);
      return DONE;
    }
  }

  // The step's action ran and sent data to the app (a save, a submit), but its result never showed. Doing it again
  // could save or send twice, and no recovery stage can tell, so nothing re-runs it: the run stops and says so.
  // Background traffic seen on earlier steps is not counted (evidence.js). Only steps that cannot be done twice
  // have a notebook, so a fill or a plain read still recovers as before.
  if (mayHaveActed && completion.notebook && completion.notebook.mutationStarted()) {
    ctx.tracker.emit("step_fail", { si: i, fc: "sent_no_result" });
    // What actually failed, for the local log: the sentence below replaces it (MD-04: a calendar part never found).
    // Only the first line, what was waited for and whether the press was made, never Playwright's own echo of a typed value.
    const why = String((primaryErr && primaryErr.message) || "").split("\n")
      .filter((line, n) => n === 0 || /waiting for locator|performing (dbl)?click action|click action done/.test(line)).join(" ").slice(0, 300);
    appendRecoveryEvent({ event: "recovery_skipped", slug: ctx.slug, step_index: i, reason: "action-sent-request", error: why });
    const cause = Object.assign(new Error(
      "This step sent its data to the app, but the result it showed when it was recorded didn't appear. "
      + "It was not tried again, so nothing is sent twice. Check the app before running this again."),
    { fault: true, faultKind: "unconfirmed", actionMayHaveTakenEffect: true, recoveryHaltReason: "action-sent-request" });
    // The app took the data and nothing could read the result (it may be drawn on a canvas): the run's verdict is
    // "couldn't confirm", the same as any other unreadable result, never a plain failure (BUILD-107 (4)). Still an error.
    throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), {
      couldntConfirm: true,
      proof: { steps: state.proof.steps.slice(), notes: state.proof.notes.slice() },
    });
  }
}

module.exports = {
  judgeFailure,
};
