"use strict";
// Resuming a popup pause: checking the person's (or agent's) answer against the parked question and remembering it.

const { appendRecoveryEvent } = require("../../run");
const _getParkedRecovery    = require("../../recovery/recovery_park").getParked;
const _setParkedRecovery    = require("../../recovery/recovery_park").setParked;

// Outcome-fork pause/resume: a popup decision only a person can make. A planned pause, never
// recovery -- and a human (not a model) answers it; see fork_pause.js's header.
const pickMemory = require("../../popups/pick_memory");
const popupMemory = require("../../popups/popup_memory");
const stepSkipMemory = require("../../popups/step_skip_memory");
const { validateForkAnswer, buildForkRequest, checkReviewRetry, clearReviewRetry, REVIEW_RETRY_MAX } = require("../../popups/fork_pause");
const { CONXA_DATA_DIR } = require("../settings");
const { _unansweredNativeBoxes, _discardPark } = require("../parks");
const { err } = require("../replies");
const { GO_ON, endEarly } = require("./end");
const { _versionOf } = require("./load_skills");

async function resumeFork(r) {
  // Outcome-fork resume: a person answered "which option for this popup?". Like a hand-over there
  // is no page-drift refusal (the person may have clicked in the page themselves; run/popup_answer.js looks
  // again), but an unusable answer gets a bounded re-ask rather than a failure.
  // A call that names an outcome_fork step AND carries an answer, with no matching fork park,
  // is refused outright: restarting on a fresh page would answer a popup that is not there.
  // A guard pause parked AT a fork's index (a destructive option, test guard on) is a different
  // park and falls through to the guard resume in resume_guard.js.
  const _forkAnswerKey = String(r.primary.resumeFrom);
  // EXEC-49 P5: an agent-answered popup can pause at a step that is not a fork, so the step type no
  // longer decides; the park (forkStepIndex === resume_from) does. An agent_span keeps its own path.
  const _forkAnswered = r.resolved.length === 1 && r.primary.isResume
    && r.primary.steps[r.primary.resumeFrom] && r.primary.steps[r.primary.resumeFrom].type !== "agent_span"
    && Object.prototype.hasOwnProperty.call(r.primary.reviewResults || {}, _forkAnswerKey);
  const _peekForkPark = _forkAnswered ? _getParkedRecovery(r.parkKey) : null;
  r.resumeForkStep = !!(_forkAnswered && _peekForkPark && _peekForkPark.forkStepIndex === r.primary.resumeFrom);
  if (_forkAnswered && !r.resumeForkStep) {
    const _nativeExpired = _unansweredNativeBoxes.get(r.parkKey) === r.primary.resumeFrom;
    _unansweredNativeBoxes.delete(r.parkKey);
    appendRecoveryEvent({ event: "fork_resume_refused", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
    r.runTracker.emit("wf_fail", { dur: Date.now() - r.wfStartAt, fsi: r.primary.resumeFrom, fc: "fork_resume_refused" });
    await endEarly(r);
    if (_nativeExpired) {
      const n = r.primary.resumeFrom + 1;
      return { ...err(
        `No answer came in time for the page's OK/Cancel box at step ${n}, so Cancel was pressed and the run ended. ` +
        `I couldn't confirm that step ${n} finished: check the app before running "${r.primary.entry.slug}" again.`
      ), structuredContent: { outcome: "couldnt_confirm" } };
    }
    return err(
      `The question at step ${r.primary.resumeFrom + 1} waited too long for an answer, so the run ended there. ` +
      "Nothing was done after it asked. Run it again to start from the beginning."
    );
  }
  if (r.resumeForkStep) {
    const forkPark = _peekForkPark;
    const validation = validateForkAnswer(r.primary.reviewResults[_forkAnswerKey], forkPark.forkChoices || [], (forkPark.forkInfo || {}).fields, !!(forkPark.forkInfo || {}).personOnly);
    if (!validation.valid) {
      if (!checkReviewRetry(r.primary.entry.slug, r.primary.resumeFrom)) {
        clearReviewRetry(r.primary.entry.slug, r.primary.resumeFrom);
        await _discardPark(r.parkKey, "fork_retry_exhausted");
        await endEarly(r);
        return err(
          `The popup decision at step ${r.primary.resumeFrom + 1} did not get a usable answer after ` +
          `${REVIEW_RETRY_MAX} attempt(s): ${validation.errors.join("; ")}. Call execute_skill again without ` +
          `resume_from to restart the skill from the beginning.`
        );
      }
      // Re-ask against the current page; the park (and its TTL) stays alive.
      const _man = r.primary.entry.manifest || {};
      const forkResp = await buildForkRequest(forkPark.page, r.primary.resumeFrom, forkPark.forkInfo || { choices: [] }, {
        validationErrors: validation.errors,
        workflow: _man.name || r.primary.entry.slug,
        goal: _man.description || "",
      });
      await endEarly(r, { receipt: false });
      return forkResp;
    }
    clearTimeout(forkPark.timer);
    _setParkedRecovery(r.parkKey, null);
    r.park = forkPark;
    clearReviewRetry(r.primary.entry.slug, r.primary.resumeFrom);
    // A question about which of several tied options was meant is answered into the pick itself, not into a popup.
    if (forkPark.forkInfo && forkPark.forkInfo.pickTie && !forkPark.forkInfo.noMemory && !["__stop__", "__skip__"].includes(validation.choice)) {
      try {
        const _s = r.primary.steps[r.primary.resumeFrom] || {};
        pickMemory.remember(CONXA_DATA_DIR, r.primary.entry.workspace_id, r.primary.entry.slug, `${_s.source_step_key || String(r.primary.resumeFrom)}${forkPark.forkInfo.element ? "@element" : ""}`, forkPark.forkInfo.asked, validation.choice, _versionOf(r.primary.entry));
      } catch (_) { /* not remembered: the next run asks again */ }
    }
    const _fi = forkPark.forkInfo || {};
    r.primary.inputs[`${_fi.skipStep ? "__skip_choice_" : _fi.element ? "__element_choice_" : _fi.pickTie ? "__pick_choice_" : "__fork_choice_"}${r.primary.resumeFrom}`] = validation.choice;
    // Only a person's "skip it" is kept for later runs.
    if (_fi.skipStep && validation.choice !== "__stop__" && (r.primary.reviewResults[_forkAnswerKey] || {}).by === "person") {
      try {
        stepSkipMemory.remember(CONXA_DATA_DIR, r.primary.entry.workspace_id, r.primary.entry.slug, _fi.skipStep, _versionOf(r.primary.entry));
      } catch (_) { /* not remembered: the next run asks again */ }
    }
    if (forkPark.forkInfo && forkPark.forkInfo.agent) {
      r.primary.inputs[`__fork_agent_${r.primary.resumeFrom}`] = 1;
      if (forkPark.forkInfo.acted) r.primary.inputs[`__fork_acted_${r.primary.resumeFrom}`] = 1;
      if (forkPark.forkInfo.shim) r.primary.inputs[`__fork_shim_${r.primary.resumeFrom}`] = 1; // the box was refused in the page (BUILD-117 (4).1)
      // The step's own pre-action page, so its result is re-checked as an unpaused step's is (BUILD-117 (4)).
      if (forkPark.forkInfo.acted && forkPark.stateBaseline) r.primary.inputs[`__fork_baseline_${r.primary.resumeFrom}`] = forkPark.stateBaseline;
      // Studio's test put the popup to the person (BUILD-117 (4)): wording only, the agent's rules still apply.
      if ((r.primary.reviewResults[_forkAnswerKey] || {}).by === "person") r.primary.inputs[`__fork_person_${r.primary.resumeFrom}`] = 1;
      if (validation.choice !== "__stop__") {
        if (validation.fills) r.primary.inputs[`__fork_fills_${r.primary.resumeFrom}`] = validation.fills;
        // Only a person's answer is kept for later runs, never a model's.
        if ((r.primary.reviewResults[_forkAnswerKey] || {}).by === "person" && _fi.signature
            && r.primary.reviewResults[_forkAnswerKey].often !== "once") {
          try {
            popupMemory.remember(CONXA_DATA_DIR, r.primary.entry.workspace_id, r.primary.entry.slug, { signature: _fi.signature, choice: validation.choice, fills: validation.fills,
              version: _versionOf(r.primary.entry), often: r.primary.reviewResults[_forkAnswerKey].often,
              step_key: (r.primary.steps[r.primary.resumeFrom] || {}).source_step_key || String(r.primary.resumeFrom) });
          } catch (_) { /* not remembered: the next run asks again */ }
        }
      }
    }
    appendRecoveryEvent({ event: "fork_answered", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom, choice: validation.choice });
    r.runTracker.emit("fork_answered", { si: r.primary.resumeFrom });
  }
  return GO_ON;
}

module.exports = { resumeFork };
