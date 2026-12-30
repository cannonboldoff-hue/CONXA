"use strict";
// Everything read and armed before the action: page size, robot check, baselines, notebook, dialogs.

const pageScripts = require("../../page_scripts");
const { evalOn } = require("../../page/page_eval");
const { tabsNow, ignoreOpenTabs } = require("../../page/tabs");
const { appendRecoveryEvent } = require("../../recovery/recovery_log");
const { COMPLETION_GATE_ENABLED } = require("../../run_config");
const { captureCompletionBaseline } = require("../../proof/completion");
const proof = require("../../proof/proof");
const { wantedValue, readBlocks, hasTypedWords } = require("../../proof/result_probes");
const { isNonIdempotent } = require("../../step_utils");
const {
  capturePreStepSignature,
  needsStateChangedBaseline,
  watchedTexts,
  watchedAbsents,
  countTextAcross,
} = require("../../proof/assertions");
const { baseSelector } = require("../../page/locators");
const { answerDialog, recordedDialogType, promptAnswer } = require("../../handlers");
const { maybeCapturePreStep } = require("../../recovery/cascade");
const { checkGeometry } = require("../../page/page_geometry");
const { HUMAN_CHECK_MESSAGE, humanCheckBlocking, robotCheckShowing } = require("../../page/human_check");
const { PAGE_SIZE_MESSAGE, PAGE_HIDDEN_MESSAGE, stepFailure, POPUP_OWNERS } = require("../failures");
const { uploadFileName, identityNeedle, openedTabOf, fileStepAfter, laterCheckOf } = require("../step_info");
const { waitForPageToAnswer } = require("../page_watch");
const { probeFaults } = require("../faults");
const { noteBackground, openNotebook } = require("../notebook");
const { checkTypedBoxes } = require("../typed_boxes");
const { mayAskAboutBox, setBoxShim } = require("../native_box");
const { handleLateFork } = require("../fork_step");

async function prepareAction(s) {
  const { ctx, state, steps, i, step, page } = s;
  if (state.armedFork && step.type !== "outcome_fork") await handleLateFork(ctx, state, steps, i, step, page);
  // The page must still be the size the workflow was recorded at: a step on a drifted page (zoomed,
  // clipped) would click the wrong place or find nothing. The host panel repairs it; if it can't, stop.
  const geometry = await checkGeometry(page, ctx);
  if (!geometry.ok) {
    if (geometry.unsupported) {
      if (!ctx.geometryWarned) {
        ctx.geometryWarned = true;
        state.warnings.push("The test browser is not at its normal size and this version of Conxa can't reset it. Buttons may look zoomed or cut off.");
      }
    } else {
      ctx.tracker.emit("step_fail", { si: i, fc: "fault_page_size" });
      appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: "page_size", source: "geometry", live: Array.isArray(geometry.live) ? geometry.live : null });
      const hidden = Array.isArray(geometry.live) && geometry.live[0] === 0;
      throw stepFailure(step, i, Object.assign(new Error(hidden ? PAGE_HIDDEN_MESSAGE : PAGE_SIZE_MESSAGE), { fault: true, faultKind: "page_size" }), null, state.warnings);
    }
  }
  // A robot check is never acted on and never retried: the run stops before the step, and only a hand-over step lets a
  // person do it (human_check.js). A fault, so no recovery tier and no AI ever runs for it.
  const wall = await humanCheckBlocking(page, step);
  if (wall) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fault_human_check" });
    appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: "human_check", source: wall });
    throw stepFailure(step, i, Object.assign(new Error(HUMAN_CHECK_MESSAGE), { fault: true, faultKind: "human_check" }), null, state.warnings);
  }
  // A step that sends a form: every box the run typed for it must still hold what was typed (BUILD-110 (1)).
  await checkTypedBoxes(ctx, state, step, i, page);
  noteBackground(ctx);
  await waitForPageToAnswer(ctx, page, step, i);
  const preShot = await maybeCapturePreStep(page, step);
  const primarySelector = baseSelector(step, state.inputs);
  // Pre-action baseline for the state_changed assertion (only captured when the step actually
  // carries one — cheap, but no reason to pay it on every step).
  const watched = watchedTexts(step, state.inputs);
  const watchedGone = watchedAbsents(step, state.inputs);
  const stateBaseline = needsStateChangedBaseline(step) || watched.length || watchedGone.length ? await capturePreStepSignature(page, watched, watchedGone) : null;
  // Completion gate: what the page shows before the action, so only NEW progress/errors count after.
  // The evidence notebook opens here too: from now until the verdict it writes down what every tab this run
  // owns and every visible frame shows, and the request/response facts, so the gate is not limited to one page.
  let completion = { baseline: null, sinceMs: 0 };
  if (COMPLETION_GATE_ENABLED && isNonIdempotent(step)) {
    const notebook = await openNotebook(ctx, page, null, uploadFileName(step, state.inputs, ctx.steps) || identityNeedle(step, state.inputs));
    completion = { baseline: await captureCompletionBaseline(page, notebook), sinceMs: Date.now(), attempted: true, notebook };
    if (notebook) notebook.fileStep = fileStepAfter(ctx, state, steps, i);
    // The words the person typed as proof are read off the page afterwards: what the page said before is kept to compare.
    if (notebook && hasTypedWords(step.validation && step.validation.effect)) notebook.blocksBefore = await readBlocks(page);
    // What the app already says is wrong, so the look after the plan's last step (or an upload) counts only what is new.
    if (proof.effectKind(step) === "upload" || step === ctx.lastActStep) {
      completion.sigBefore = await capturePreStepSignature(page).catch(() => null);
      completion.faultBefore = await probeFaults(page);
      completion.robotBefore = await robotCheckShowing(page);
    }
  }

  // EXEC-29 — a native dialog blocks the very Playwright call that opens it: click()/fill()/
  // etc. do not resolve until the dialog is answered (this is Chromium/CDP behavior, not
  // something Playwright can be told to skip). Waiting for the FOLLOWING dialog_accept/
  // dialog_dismiss step to drain ctx.dialogQueue — which is what a pack compiled before this
  // fix does, and which HANDLERS["dialog_accept"] still supports (handlers/dialogs.js) for exactly that
  // reason — therefore deadlocks: that step can never run because this one's action promise
  // never returns. Arming the answer here, one step ahead of dispatch, means Chromium's
  // dialog resolves the instant it opens and THIS step's own action returns normally. Safe to
  // race with the old drain path (answerDialog tolerates being called twice on one dialog —
  // see its comment in handlers/dialogs.js).
  const nextStep = steps[i + 1];
  completion.nextStep = nextStep;
  const openedTab = openedTabOf(ctx, steps, i, tabsNow(ctx.tabs));
  if (openedTab && state.loopDepth) ignoreOpenTabs(ctx.tabs); // a tab that came late for the last row is not this one's
  // "A later step acts on the row this one made" proves nothing if the name was already on the page: look before acting.
  // Unreadable counts as already there.
  const row = laterCheckOf(step.validation && step.validation.effect);
  if (completion.notebook && row && row.probe.row_step) {
    const name = wantedValue(row.probe.key, state.inputs);
    completion.notebook.rowWasAbsent = !!name && (await countTextAcross(page, name, false, true).catch(() => null)) === 0;
  }
  let unarmDialog = null;
  if (nextStep && (nextStep.type === "dialog_accept" || nextStep.type === "dialog_dismiss")) {
    const onDialog = (dialog) => { answerDialog(dialog, nextStep, state.inputs).catch(() => {}); };
    page.once("dialog", onDialog);
    unarmDialog = () => { try { page.off("dialog", onDialog); } catch (_) {} };
    // A host-owned browser is Electron, which never raises a prompt() (page_scripts.armPrompt): the page is given
    // the recorded answer instead, in every frame, one-shot. A real Chromium keeps the native dialog path above.
    if (ctx.hostOwned && recordedDialogType(nextStep) === "prompt") {
      const answer = nextStep.type === "dialog_dismiss" ? null : promptAnswer(nextStep, state.inputs);
      await Promise.all(page.frames().map((f) => evalOn(f, pageScripts.armPrompt, answer).catch(() => null)));
    }
  }

  // A host-owned browser never shows the page's own OK/Cancel box to a person (BUILD-117 (4).1): where a person may be
  // asked about it, the page's confirm() is swapped for one that refuses at once and tells the run (askAboutNativeQuestion).
  if (ctx.hostOwned) await setBoxShim(page, mayAskAboutBox(ctx, state, step, nextStep) && !POPUP_OWNERS.has(step.type), state);
  Object.assign(s, { preShot, primarySelector, stateBaseline, completion, nextStep, openedTab, unarmDialog });
}

module.exports = {
  prepareAction,
};
