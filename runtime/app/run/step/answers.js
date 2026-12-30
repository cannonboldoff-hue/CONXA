"use strict";
// First look at a step: cancel, run_if, the person's answers, a left-over alert and the agent's verdict.

const { appendRecoveryEvent } = require("../../recovery/recovery_log");
const { interpolate } = require("../../interpolate");
const fork = require("../../popups/fork");
const pickMemory = require("../../popups/pick_memory");
const { askedName } = require("../../resolution");
const { stepFailure, failOnUnexpectedAlert } = require("../failures");
const { runIfDecision, markPick } = require("../step_info");
const { skipMissingStep } = require("../skip_missing");
const { DONE } = require("./done");

function stopAtQuestion(ctx, state, step, i, st) {
  ctx.tracker.emit("fork_decided", { si: i, st, mode: "stop", src: "human" });
  ctx.tracker.emit("step_fail", { si: i, fc: "fork_stopped_by_user" });
  throw stepFailure(step, i, Object.assign(new Error("Stopped at the question, as you chose."), { forkDecisionNeeded: true }), null, state.warnings);
}

function applyAnswers(s) {
  const { ctx, state, steps, i, step } = s;
  if (ctx.cancelCheck && ctx.cancelCheck()) {
    throw Object.assign(new Error("Execution cancelled"), { cancelled: true });
  }
  // run_if: a step that runs only when an input says so ("skip this field when it's empty"). It reads
  // the run's inputs and nothing else -- never the page -- so whether a step ran is decided by what the
  // caller supplied, and is reported rather than silent.
  const gate = runIfDecision(step, state.inputs);
  if (gate && gate.skip) {
    state.skippedByInput.push({ index: i, intent: step.intent || "", input: gate.input });
    if (ctx.onPhase) ctx.onPhase(`step_${i}_skipped_by_input`, { step: i, input: gate.input });
    return DONE;
  }
  if (ctx.onStep) ctx.onStep(i, { path: state.stepPath.slice(), step });
  markPick(steps, i, state);
  // The person said which of the tied options they meant: the pick is made again with exactly that label.
  const skipKey = `__skip_choice_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, skipKey)) {
    const said = String(state.inputs[skipKey]);
    delete state.inputs[skipKey];
    if (said === fork.STOP_CHOICE) {
      stopAtQuestion(ctx, state, step, i, "skip");
    }
    ctx.tracker.emit("fork_decided", { si: i, st: "skip", mode: "run", src: "human" });
    skipMissingStep(ctx, state, step, i);
    return DONE;
  }
  const pickKey = `__pick_choice_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, pickKey)) {
    const said = String(state.inputs[pickKey]);
    delete state.inputs[pickKey];
    if (said === fork.STOP_CHOICE) {
      stopAtQuestion(ctx, state, step, i, "pick");
    }
    ctx.tracker.emit("fork_decided", { si: i, st: "pick", opt: "label", mode: "run", src: "human" });
    step._pick_answer = said;
  } else if (ctx.savedPicks && step.handler_hints && step.handler_hints.choice && typeof step.value === "string") {
    // The person chose between these options on an earlier run: that label is tried first (handlers/choice.js checks it is still offered).
    step._saved_pick = pickMemory.recall(ctx.savedPicks, step.source_step_key || String(i), interpolate(step.value, state.inputs));
  }
  // A pre-filled dropdown's list can show the wanted row twice; the rows are only known once it is open (EZ-93).
  if (ctx.savedPicks) step._saved_rows = (rows, value) => {
    const stepKey = step.source_step_key || String(i);
    const any = pickMemory.keyOf(stepKey, `${value} rows x`).slice(0, -1); // built like the full key, so it is its start
    return { exact: pickMemory.recall(ctx.savedPicks, stepKey, rows),
      any: Object.entries(ctx.savedPicks).filter(([k]) => k.startsWith(any)).map(([, row]) => row) };
  };
  // The same for an element whose name changed (the question is asked at the step; the answer is kept under "@element").
  const elementKey = `__element_choice_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, elementKey)) {
    const said = String(state.inputs[elementKey]);
    delete state.inputs[elementKey];
    if (said === fork.STOP_CHOICE) {
      stopAtQuestion(ctx, state, step, i, "element");
    }
    ctx.tracker.emit("fork_decided", { si: i, st: "element", mode: "run", src: "human" });
    if (said === fork.SKIP_CHOICE) {
      skipMissingStep(ctx, state, step, i, "you chose to skip it, because its button has another name now");
      return DONE;
    }
    step._element_answer = said;
  } else if (ctx.savedPicks && step.identity_bundle) {
    step._saved_element = pickMemory.recall(ctx.savedPicks, `${step.source_step_key || String(i)}@element`,
      askedName(step, state.inputs));
  }
  // An alert the previous step left behind, which this step does not answer: the app spoke between steps.
  failOnUnexpectedAlert(ctx, state, step, i, step, null);

  // EXEC-49 P5 (G8): the agent looked at the page and said this is not a moved element. Honour it by
  // ending the run with its reason: a verdict can only make a run stop sooner, never act further.
  if (step._agent_verdict) {
    const v = step._agent_verdict;
    const why = v.why ? `: ${v.why}` : "";
    appendRecoveryEvent({ event: "agent_verdict", slug: ctx.slug, step_index: i, kind: v.kind });
    ctx.tracker.emit("step_fail", { si: i, fc: `agent_verdict_${v.kind}` });
    const cause = v.kind === "decision"
      ? Object.assign(new Error(`The assistant stopped the run at a decision nobody authorised${why}`), { forkDecisionNeeded: true })
      : Object.assign(new Error(`The assistant stopped the run: the app reported a problem${why}`), { fault: true, faultKind: v.kind });
    throw stepFailure(step, i, cause, null, state.warnings);
  }
}

module.exports = {
  applyAnswers,
};
