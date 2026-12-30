"use strict";
// What an earlier call left for this step: proof re-check, popup answer, done by hand, saved popup.

const { openNotebook } = require("../notebook");
const { confirmCompleted } = require("../completion_gate");
const { proveStep } = require("../prove");
const { openedTabOf } = require("../step_info");
const { POPUP_OWNERS } = require("../failures");
const { answerBlockingPopup } = require("../popup_answer");
const { applySavedPopup } = require("../popups");
const { DONE, stepDone } = require("./done");

async function resumeStep(s) {
  const { ctx, state, steps, i, step, page } = s;
  // Proof of Done: this step was parked while its work was still running, and the caller has come back to check.
  // It is a RE-CHECK, never a re-run: nothing is clicked or uploaded again. The page is measured against what it
  // showed before the action; the verdict (done, failed, or still working and parked again) follows the same rules.
  const recheckKey = `__proof_recheck_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, recheckKey)) {
    let baseline = null;
    try { baseline = JSON.parse(String(state.inputs[recheckKey])); } catch (_) { baseline = null; }
    delete state.inputs[recheckKey];
    const notebook = baseline ? await openNotebook(ctx, page, baseline) : null;
    const completion = { baseline: baseline || null, sinceMs: Date.now(), attempted: true, notebook };
    const gateV = await confirmCompleted(ctx, state, step, i, page, completion, null);
    await proveStep(ctx, state, step, i, { gate: gateV, notebook });
    ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_rechecked" });
    stepDone(state, step, page);
    return DONE;
  }

  // EXEC-49 P5: server/execute/resume_fork.js bound an answer for a popup that blocked THIS (non-fork) step on the previous call.
  if (step.type !== "outcome_fork" && Object.prototype.hasOwnProperty.call(state.inputs, `__fork_choice_${i}`)) {
    if (await answerBlockingPopup(ctx, state, step, page, i, openedTabOf(ctx, steps, i))) return DONE;
  }

  if (state.inputs.__by_hand_note) { state.warnings.push(state.inputs.__by_hand_note); delete state.inputs.__by_hand_note; }

  // Parked for the person to do this very step (stepDoneByHand), and they did: it is never done again.
  if (state.inputs[`__handover_did_${i}`] === true) {
    delete state.inputs[`__handover_did_${i}`];
    state.warnings.push(`Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} was done by hand.`);
    stepDone(state, step, page);
    return DONE;
  }

  // A popup the person answered before can show at any time: answer it the same way before this step.
  if (!POPUP_OWNERS.has(step.type)) await applySavedPopup(ctx, state, step, i, page);
}

module.exports = {
  resumeStep,
};
