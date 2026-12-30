"use strict";
// The attempt itself: act, verify and prove; a failure is kept for the stages after it.

const { verifyStep } = require("../../proof/assertions");
const { executeStep } = require("../../handlers");
const { asArray, asObject } = require("../../step_utils");
const { captureEarlyDomSnapshot } = require("../../resolution");
const { failOnUnexpectedAlert } = require("../failures");
const { closeNotebook } = require("../notebook");
const { confirmCompleted } = require("../completion_gate");
const { emitVerifyResult, proveStep } = require("../prove");
const { noteTypedBox } = require("../typed_boxes");
const { askAboutNativeQuestion } = require("../native_box");
const { DONE, stepDone } = require("./done");

async function attemptStep(s) {
  const { ctx, state, i, step, page, preShot, stateBaseline, completion, nextStep, openedTab, unarmDialog } = s;
  let primaryErr = null;
  const queuedBefore =Array.isArray(ctx.dialogQueue) ? ctx.dialogQueue.length : 0; // boxes already open (BUILD-106 (1))
  try {
    const io = { downloadQueue: ctx.downloadQueue, dialogQueue: ctx.dialogQueue, runKeep: state };
    await executeStep(page, step, state.inputs, io);
    await noteTypedBox(ctx, state, step, page);
    failOnUnexpectedAlert(ctx, state, step, i, nextStep, preShot);
    await askAboutNativeQuestion(ctx, state, step, i, page, nextStep, queuedBefore, stateBaseline);
    // "Close it if it shows up" met another popup, or one only a person may answer: nothing was pressed, so "it is gone"
    // is not this step's to prove (PG-50). If it is in the way, the next step names it and puts it to the person.
    const leftOpen = step.type === "try_dismiss" && io.nothingToClose && (io.otherPopup || io.leftOpen);
    // Phase 8: independent post-condition verification.
    const verdict = leftOpen ? { pass: true, results: [] } : await verifyStep(page, step, state.inputs, stateBaseline, ctx.dialogQueue, { openedTab });
    // Fleet-visible audit: one event per step that actually carries assertions, pass or fail,
    // so advisory-assertion decay shows up as a drift signal before it becomes a hard failure.
    emitVerifyResult(ctx, i, verdict);
    if (!verdict.pass) {
      ctx.tracker.emit("verify_fail", { si: i, ch: verdict.channel });
      throw Object.assign(new Error(`Verification failed: ${verdict.channel}`), {
        verifyFail: true,
        verifyResults: verdict.results,
      });
    }
    if (step.type === "try_dismiss" && io.nothingToClose) {
      // "Close it if it shows up", and it did not: nothing was pressed, so "the app accepted the request" can never come
      // (PG-24). Its other checks (the box is gone) were read above. A popup that was closed is proven as always.
      state.notShown = [...asArray(state.notShown).filter((late) => late.step !== step), { step, page }]; // it may show later (closeLate)
      if (io.otherPopup) state.warnings.push(`A popup ("${io.otherPopup}") was left open: it is not the one that was closed while recording.`);
      else if (io.leftOpen) state.warnings.push("A popup was left open: only a person may answer it.");
      if (completion.notebook) closeNotebook(ctx, completion.notebook);
      await proveStep(ctx, state, { ...step, destructive: false, validation: { ...asObject(step.validation), effect: null } }, i, { verify: verdict });
    } else {
      const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
      await proveStep(ctx, state, step, i, { verify: verdict, gate: gateV, preShot, notebook: completion.notebook, filesChosen: io.filesChosen, heldValue: io.heldValue });
    }
    // BUILD-30: set by resolution/resolve_step.js::maybeScrollForVirtualization when this step only
    // resolved after a scroll pass — a distinct success reason so BUILD-28's drift dashboard
    // stops classifying a virtualized row as drift; it isn't a page redesign, it's a scroll
    // position.
    ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_compiled", virtualScroll: !!step._used_virtual_scroll });
    stepDone(state, step, page);
    return DONE;
  } catch (err) {
    if (err && err.completionGate) throw err; // the action already happened: never recover into a re-run
    primaryErr = err;
    // The action hung on the page's own OK/Cancel box: ask about it before any evidence is read off a blocked page.
    await askAboutNativeQuestion(ctx, state, step, i, page, nextStep, queuedBefore, stateBaseline);
    primaryErr.earlyDomSnapshot = await captureEarlyDomSnapshot(page, step, state.inputs);
    primaryErr.failedPage = page;
  } finally {
    // A dialog that never opened (this click didn't actually trigger one — drift, a wrong
    // element, whatever) must not stay armed into recovery or a later step: it would wrongly
    // auto-answer the NEXT real dialog this run happens to hit, with an answer meant for a
    // different one. `.once` already self-removes after firing; this is only load-bearing
    // for the case where it never fires.
    if (unarmDialog) unarmDialog();
  }
  s.primaryErr = primaryErr;
}

module.exports = {
  attemptStep,
};
