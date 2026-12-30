"use strict";
// The recovery cascade, what a step it could not heal may still do, and the success that follows.

const { mapErrorToCode } = require("../../tracker");
const { classifyException, remedyFor, buildRepairEvent } = require("../../recovery/recovery");
const { needsStateChangedBaseline } = require("../../proof/assertions");
const { recoverStep, createActionGuard } = require("../../recovery/cascade");
const { stepFailure } = require("../failures");
const { confirmCompleted } = require("../completion_gate");
const { emitVerifyResult, proveStep } = require("../prove");
const { noteTypedBox } = require("../typed_boxes");
const { safePageUrl, emitAppObs } = require("../page_watch");
const { askWhichOption, askWhichElement, elementChangedMessage } = require("../ask_person");
const { missingStepSkipped, maySkipChanged } = require("../skip_missing");
const { askAboutBlockingPopup, closeLate, popupHandedOver, applySavedPopup } = require("../popups");
const { stepDoneByHand } = require("../by_hand");
const { DONE, AGAIN, stepDone } = require("./done");

async function recoverOrFail(s) {
  const { ctx, state, i, frame, step, page, preShot, primarySelector, stateBaseline, completion, nextStep, openedTab, primaryErr, mayHaveActed } = s;
  // EXEC-24 — seed the guard with what we already know about the primary attempt. Two ways
  // the step's action may already have run: it threw from inside the action callback
  // (`mayHaveActed`, set at the withLocator seam), or it completed and only its post-condition
  // failed (`verifyFail`) — that one definitely acted. `stateBaseline` is the page as it was
  // before this step touched anything, which is what the guard compares against.
  const guard = createActionGuard(step, {
    acted: !!(primaryErr && (primaryErr.mayHaveActed || primaryErr.verifyFail)),
    openedTab,
    sent: () => !!completion.notebook && completion.notebook.mutationStarted(),
    signature: needsStateChangedBaseline(step) ? stateBaseline : null, // a baseline taken only for text counts is not a page signature
  });
  // Several suggestions hold the typed words: a watched run asks which, every other run goes on to stop as before (PG-22).
  if (primaryErr.ambiguous && primaryErr.tiedLabels && !mayHaveActed) askWhichOption(ctx, state, step, page, i, primaryErr);

  const recovered = await recoverStep(page, step, state.inputs, ctx.slug, i, primarySelector, ctx.tracker, primaryErr, ctx.cancelCheck, stateBaseline, guard, ctx.dialogQueue, ctx.runCtx);
  if (!recovered) {
    if (guard.blocked) {
      primaryErr.recoveryHaltReason = guard.blocked;
      if (guard.blocked !== "destructive-no-guess") primaryErr.actionMayHaveTakenEffect = true;
    }
    // A press that did reach the page, the first one or a recovery stage's, is never reported as nothing done.
    if (guard.acted) primaryErr.actionMayHaveTakenEffect = true;
    // PROD-3: an irreversible step recovery could not heal is never handed to the agent for a
    // candidate override, whichever stage it stopped at — a step_overrides pick is
    // re-identification by another name, the one thing a destructive step must never do. This
    // used to be implied by cascade.js halting before Layer 2 and setting `destructive-no-guess`
    // on the guard; now that the same-element Layer 2 stages run for destructive steps too, the
    // rule is stated here instead of inferred from where the cascade stopped.
    if (step.destructive === true) primaryErr.destructiveHalt = true;
    // A recovery stage found only elements with other names (or look-alikes): a person chooses, or the run stops.
    if (step._doubt && step._doubt.placed) {
      if (!guard.acted && !mayHaveActed) askWhichElement(ctx, state, step, page, i, step._doubt);
    } else if (step._doubt) {
      Object.assign(primaryErr, { elementDoubt: true, doubt: step._doubt, message: elementChangedMessage(i, step._doubt, guard.acted) });
      if (!guard.acted && !mayHaveActed) askWhichElement(ctx, state, step, page, i, step._doubt, await maySkipChanged(ctx, state, step, page, nextStep));
      ctx.tracker.emit("step_fail", { si: i, fc: "element_changed" });
      throw stepFailure(step, i, primaryErr, preShot, state.warnings);
    }
    if (primaryErr.resolveMiss && !guard.acted && !mayHaveActed && !primaryErr.decisionDialog
        && await missingStepSkipped(ctx, state, step, page, i, nextStep)) return DONE;
    if (primaryErr.resolveMiss && !guard.acted && !mayHaveActed && !primaryErr.decisionDialog && await stepDoneByHand(ctx, state, step, i, page)) {
      stepDone(state, step, page);
      return DONE;
    }
    if (primaryErr.decisionDialog) {
      emitAppObs(ctx.tracker, i, safePageUrl(page), primaryErr.decisionDialog.title, primaryErr.decisionDialog.buttons, false);
      // "Close it if it shows up", and it shows only now: done as recorded, then this step again, once.
      if (!guard.acted && !mayHaveActed && !frame.lateClosed && await closeLate(ctx, state, i, page)) {
        frame.lateClosed = true;
        return AGAIN;
      }
      // Typing the same words again changes nothing, so a box that did not keep them may be filled again (PG-46).
      const mayRepeat = (!guard.acted && !mayHaveActed) || (primaryErr.verifyFail && ["fill", "type"].includes(step.type));
      const pressedAndSent = guard.acted && guard.sent(); // both ways on from here do the step again (PG-29)
      // The popup showed after this step began: answer it as saved, then do the step again, once.
      if (!pressedAndSent && !frame.popupRetried && step.destructive !== true && await applySavedPopup(ctx, state, step, i, page, primaryErr.decisionDialog)) {
        frame.popupRetried = true;
        return AGAIN;
      }
      if (!pressedAndSent) await askAboutBlockingPopup(ctx, state, step, page, i, primaryErr, stateBaseline);
      if (mayRepeat && await popupHandedOver(ctx, state, step, page, i, primaryErr.decisionDialog, frame)) {
        return AGAIN;
      }
    }
    ctx.tracker.emit("step_fail", { si: i, fc: mapErrorToCode(primaryErr) });
    throw stepFailure(step, i, primaryErr, preShot, state.warnings);
  }

  // Phase 9: emit a structured drift signal for the fleet flywheel (admin-gated; never
  // mutates the local pack). `recovered` carries the winning tier/method when available.
  const klass = classifyException(primaryErr);
  ctx.tracker.emit("repair_event", buildRepairEvent(step, i, {
    tier: recovered && recovered.tier ? recovered.tier : "L2",
    method: recovered && recovered.method ? recovered.method : "",
    klass,
    driftHint: remedyFor(klass),
  }));

  emitVerifyResult(ctx, i, guard.lastVerify);
  const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
  await proveStep(ctx, state, step, i, { verify: guard.lastVerify || null, gate: gateV, recovered: true, preShot, notebook: completion.notebook });
  await noteTypedBox(ctx, state, step, page);
  state.recoveredSteps++;
  stepDone(state, step, page);
}

module.exports = {
  recoverOrFail,
};
