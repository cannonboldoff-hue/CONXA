"use strict";
// Failures no retry or recovery can fix: bad input, another name on the button, record not found, sign-in.

const pageStatus = require("../../page/page_status");
const { stepFailure, unconfirmedStop } = require("../failures");
const { isAuthFailure, signInPopup } = require("../sign_in");
const { askWhichOption, askWhichElement, elementChangedMessage, waitForPerson } = require("../ask_person");
const { maySkipChanged } = require("../skip_missing");
const { DONE, AGAIN } = require("./done");

async function refuseStep(s) {
  const { ctx, state, steps, i, step, stepStartedAt, page, preShot, nextStep, primaryErr } = s;
  // Same reasoning as the auth check below: the caller supplied input the page cannot accept
  // (a folder of 20 files for a single-file upload control). No amount of re-finding the
  // element fixes that, and letting it reach Tier 3+ would spend LLM tokens on a mistake the
  // error message already explains. Fail straight through with that message intact.
  if (primaryErr && primaryErr.badInput) {
    // The dropdown said why itself; a guess that the app was redesigned would only mislead (EZ-93).
    if (primaryErr.shownValue) state.warnings = state.warnings.filter((w) => !w.startsWith("This app may have been redesigned"));
    if (primaryErr.tiedLabels) askWhichOption(ctx, state, step, page, i, primaryErr);
    // A list row that was pressed and then ignored, where the press may have done something all the same.
    if (primaryErr.rowPressed && (step.destructive === true || pageStatus.mutationStarted(page, stepStartedAt))) {
      throw unconfirmedStop(ctx, state, step, i, preShot, ` ${primaryErr.message}`);
    }
    ctx.tracker.emit("step_fail", { si: i, fc: primaryErr.tiedLabels ? "pick_ambiguous" : "bad_input" });
    throw stepFailure(step, i, primaryErr, preShot, state.warnings);
  }

  // The page shows an element with a different name than the recorded one (resolution/names.js::nameDoubt). Before the cascade:
  // every stage there would refuse the same element again, and the person can be asked (or the run stopped) now.
  if (primaryErr && primaryErr.elementDoubt) {
    if (!primaryErr.mayHaveActed) askWhichElement(ctx, state, step, page, i, primaryErr.doubt, await maySkipChanged(ctx, state, step, page, nextStep));
    ctx.tracker.emit("step_fail", { si: i, fc: "element_changed" });
    throw stepFailure(step, i, Object.assign(primaryErr, { message: elementChangedMessage(i, primaryErr.doubt, !!primaryErr.mayHaveActed) }), preShot, state.warnings);
  }

  // PROD-3 — a bound step whose record can't be uniquely located isn't a selector problem the
  // cascade can fix: every stage re-resolves through the same identity_bundle + entity_binding,
  // so it would just fail the same way seven more times. Fail straight through rather than
  // burning the cascade (or worse, letting some stage relax scoping and act on the wrong row).
  if (primaryErr && primaryErr.entityNotFound) {
    // on_missing: "skip" -- the author said that a record which is provably not on the page means there is
    // nothing to do here (nothing to update, nothing to delete). Only the "list is there, this record is
    // not in it" case qualifies; an ambiguous or unrendered list still fails closed, and skipping a step
    // never acts on a different row. Reported, never silent.
    if (primaryErr.entityAbsent && step.on_missing === "skip") {
      state.skippedByInput.push({ index: i, intent: step.intent || "", input: "record not on the page" });
      state.warnings.push(`Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} was skipped: its record isn't on the page.`);
      if (ctx.onPhase) ctx.onPhase(`step_${i}_skipped_missing`, { step: i });
      return DONE;
    }
    // on_missing: "ask" -- the same provable absence, but the author wants a person to look: the run
    // pauses like a hand-over (banner, file or http signal, then resume at this step) and, once the
    // person says they've dealt with it, tries the step again from the top. Still never acts on
    // another row, and an ambiguous or unrendered list still fails closed.
    if (primaryErr.entityAbsent && step.on_missing === "ask" && ctx.context) {
      const doneKey = `__handover_done_${i}`;
      if (Object.prototype.hasOwnProperty.call(state.inputs, doneKey)) {
        delete state.inputs[doneKey];
        return AGAIN;
      }
      const asked = { ...step, type: "handover", waitFor: "record", message: step.message || `“${step.intent || "This step"}”: its record isn't on the page. Fix that, then click Done.` };
      const waited = await waitForPerson(ctx, state, asked, i, page);
      if (waited.winner) {
        ctx.tracker.emit("handover_resumed", { si: i, via: waited.winner, inCall: true, reason: "on_missing" });
        return AGAIN;
      }
      throw Object.assign(new Error("handover_pause"), { handoverPause: true, stepIndex: i, step: asked, page, armed: waited.armed, dryRun: ctx.dryRun });
    }
    if (primaryErr.tiedLabels) askWhichOption(ctx, state, step, page, i, primaryErr); // several suggestions fit (PG-22)
    ctx.tracker.emit("step_fail", { si: i, fc: "entity_not_found" });
    throw stepFailure(step, i, primaryErr, preShot, state.warnings);
  }

  // A login redirect is an auth condition, not a selector/DOM problem the T1/T2 cascade can
  // fix — running it anyway just burns ~10s against a login page before server/execute/run_skills.js's own
  // isAuthFailure check (which triggers the re-auth window) gets a turn. Skip straight to
  // stepFailure so that check runs immediately.
  // A popup asking for the same thing is one too: the run goes to the site's own login page (server/execute/sign_in_lost.js), never the popup.
  const signIn = await signInPopup(ctx, state, steps, step, page);
  if (signIn || await isAuthFailure(page, steps, step)) {
    if (signIn) Object.assign(primaryErr, { signInPopup: true, decisionDialog: { title: signIn.title, buttons: signIn.buttons } });
    if (primaryErr.mayHaveActed || primaryErr.verifyFail) primaryErr.actionMayHaveTakenEffect = true;
    ctx.tracker.emit("step_fail", { si: i, fc: "auth_failure" });
    throw stepFailure(step, i, primaryErr, preShot, state.warnings);
  }
}

module.exports = {
  refuseStep,
};
