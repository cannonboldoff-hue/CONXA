"use strict";
// Popups in a step's way: reading, asking, handing over and applying a saved answer.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const popupMemory = require("../popups/popup_memory");
const learnedSteps = require("../popups/learned_steps");
const { fingerprintName } = require("../page/accessible_name");
const { normLabel } = require("../popups/choice");
const { asArray, asObject } = require("../step_utils");
const { pollPositive } = require("../proof/assertions");
const { executeStep } = require("../handlers");
const { popupInTheWay } = require("../popups/dismiss_patterns");
const { stepFailure } = require("./failures");
const { stepKeyOf } = require("./step_info");
const { observeDialog } = require("./page_watch");
const { agentPopupPause, mayHandOver, waitForPerson } = require("./ask_person");
const { byHandNow, runLearned } = require("./by_hand");
const {
  clickDialogButtonByLabel,
  fillPopupFields,
  confirmForkDialogClosed,
  countSurface,
} = require("./popup_controls");

// A step failed and a decision popup is what is in the way. Put the question to the caller, unless the
// step can't be undone (that one fails closed) or this run has nobody to ask. Throws the pause; returns
// when it should not ask, and the ordinary failure follows.
async function askAboutBlockingPopup(ctx, state, step, page, i, primaryErr, baseline = null) {
  if (!ctx.answerPopups || step.destructive === true) return;
  const blocking = await observeDialog(page, ctx);
  if (!blocking) return;
  if (primaryErr.unknownOverlay) {
    // Asked by its buttons only when it is the popup in the way, and all of them may be answered so. Else handed over.
    if ((primaryErr.decisionDialog || {}).password) return; // also one in a frame, which `blocking` cannot see
    const labels = fork.probeLabelsRaw(blocking);
    if (labels.join("|") !== asArray((primaryErr.decisionDialog || {}).buttons).join("|")) return;
    if (labels.some(fork.isIrreversibleLabel) && mayHandOver(ctx, state, step)) return;
  }
  if (fork.isAskablePopup(blocking) || (primaryErr.unknownOverlay && fork.answeredByButtons(blocking))) {
    // A step the popup made fail is done again after the answer. Only a popup left open by a step that already
    // passed (`leftBehind`) is re-checked without repeating it.
    agentPopupPause(ctx, state, step, page, i, blocking, { acted: !!primaryErr.leftBehind, baseline, personOnly: !fork.isDecisionDialog(blocking) });
  }
}

// The popup in the way (`popup`, popupInTheWay) as the memory reads it: the fuller reading of one the site marked, when
// that is the same one and not another panel, else what was seen in the way.
async function readPopup(page, ctx, popup) {
  const marked = await observeDialog(page, ctx);
  return marked && (!popup || marked.title === popup.title || fork.probeLabelsRaw(marked).join("|") === asArray(popup.buttons).join("|")) ? marked : popup;
}

// An earlier "close it if it shows up" step that found nothing at its own place: is its popup the one there now?
async function closeLate(ctx, state, i, page) {
  if (ctx.dryRun) return false;
  for (const late of asArray(state.notShown).filter((one) => one.page === page)) {
    const io = { downloadQueue: ctx.downloadQueue, dialogQueue: ctx.dialogQueue, runKeep: state };
    await executeStep(page, { ...late.step, timeout_ms: 1000 }, state.inputs, io).catch(() => { io.nothingToClose = true; });
    if (io.nothingToClose) continue;
    state.notShown = state.notShown.filter((one) => one !== late);
    appendRecoveryEvent({ event: "late_popup_closed", slug: ctx.slug, step_index: i });
    return true;
  }
  return false;
}

// A popup its buttons cannot answer for the person (a form, one the site did not mark, one that pays or deletes): the
// person deals with it on the page and clicks Done, once per step. True when they did and the step may be tried again.
async function popupHandedOver(ctx, state, step, page, i, popup, frame) {
  const doneKey = `__handover_done_${i}`; // set when the run was parked for this and came back (server/execute/resume_handover.js)
  const before = frame.popupHandled || Object.prototype.hasOwnProperty.call(state.inputs, doneKey);
  delete state.inputs[doneKey];
  if (before || !mayHandOver(ctx, state, step)) return false;
  frame.popupHandled = true;
  const signature = popupMemory.signatureOf(await readPopup(page, ctx, popup));
  const asked = { ...step, type: "handover", waitFor: "popup", message: `A popup${popup.title ? ` ("${popup.title}")` : ""} is in the way. Answer or close it, then click Done.`,
    learn: signature.button_labels.length ? {
      isStep: (payload) => pressedStep(step, payload, signature.button_labels),
      signature, step_key: stepKeyOf(step, i), ask: "What should happen when this popup shows up again?",
      choices: [{ id: "once", label: "Just once" }, { id: "sometimes", label: "Sometimes: do the same if it shows up" }, { id: "always", label: "Every time: wait for it" }],
      gone: async () => {
        const now = await readPopup(page, ctx, await popupInTheWay(page, step, state.inputs));
        return !now || !popupMemory.stillThere(popupMemory.signatureOf(now), signature);
      },
    } : null };
  const waited = await waitForPerson(ctx, state, asked, i, page);
  if (!waited.winner) throw Object.assign(new Error("handover_pause"), { handoverPause: true, stepIndex: i, step: asked, page, armed: waited.armed, dryRun: ctx.dryRun });
  byHandNow(state);
  ctx.tracker.emit("handover_resumed", { si: i, via: waited.winner, inCall: true, reason: "popup" });
  if (waited.didStep) state.inputs[`__handover_did_${i}`] = true; // the step was done by hand too: never done again
  return true;
}

// Did the person press this step's own element, not the popup's (`buttons`: what those are called), while the page was theirs?
function pressedStep(step, payload, buttons) {
  const name = normLabel(fingerprintName(asObject(asObject(step.identity_bundle).fingerprint)));
  const target = asObject(payload.target);
  return !!name && payload.action.action === step.type
    && !payload.dialog_ref && !(payload.popup_seen && buttons.some((b) => normLabel(b) === name))
    && [target.inner_text, target.aria_label, target.label_text, target.value_label].some((n) => normLabel(n) === name);
}

const POPUP_WAIT_MS = 4000;

// A popup the person answered on an earlier run (popup_memory.js, or the workflow's own popup_answers): type what they
// typed and press what they pressed. Needs nobody watching. Returns true when the popup was answered.
async function applySavedPopup(ctx, state, step, i, page, popup = null) {
  const have = [...asArray(ctx.popupAnswers), ...asArray(ctx.learned)];
  if (!have.length) return false;
  let probe = await observeDialog(page, ctx);
  // "Every time": this popup belongs before this step, so give it a few seconds to show. Missing, the step goes ahead.
  const due = have.filter((a) => a.signature && a.often === "always" && a.step_key === stepKeyOf(step, i));
  if (!popup && !probe && due.length && !ctx.dryRun) {
    // One the site did not mark is seen only by what it covers.
    await pollPositive(async () => !!((probe = await observeDialog(page, ctx)) || (popup = await popupInTheWay(page, step, state.inputs))), POPUP_WAIT_MS).catch(() => {});
  }
  const there = await readPopup(page, ctx, popup);
  const byHand = learnedSteps.forPopup(ctx.learned, popupMemory.signatureOf(there || {}));
  if (byHand) return runLearned(ctx, state, step, i, page, byHand, there);
  const saved = popupMemory.match(ctx.popupAnswers, probe);
  if (!saved) return false;
  const title = probe.title || "a popup";
  if (ctx.dryRun) {
    state.warnings.push(`Dry run: did not click "${saved.choice}" in the "${title}" popup.`);
    return false;
  }
  countSurface(ctx, state, step, i, `saved:${i}`, title);
  ctx.tracker.emit("fork_decided", { si: i, st: "unknown", mode: "run", src: "saved" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", option: saved.choice, mode: "run", source: "saved", title });
  try {
    await fillPopupFields(page, probe, saved.fills);
    await clickDialogButtonByLabel(page, saved.choice);
  } catch (e) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_click_failed" });
    throw stepFailure(step, i, e, null, state.warnings);
  }
  await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(probe), title, saved.choice);
  state.warnings.push(`The "${title}" popup was answered with "${saved.choice}", as chosen before.`);
  return true;
}

module.exports = {
  askAboutBlockingPopup,
  closeLate,
  popupHandedOver,
  applySavedPopup,
};
