"use strict";
// Decision popups: the outcome_fork step, late forks and running the chosen option.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const appKnowledge = require("../popups/app_knowledge");
const { stepFailure } = require("./failures");
const { safePageUrl, emitAppObs, observeDialog } = require("./page_watch");
const { agentPopupPause } = require("./ask_person");
const { applySavedPopup } = require("./popups");
const {
  clickDialogButtonByLabel,
  fillPopupFields,
  confirmForkDialogClosed,
  countSurface,
} = require("./popup_controls");

// RT-9: a destructive choice is checked HERE, at the fork's own index. The guard can't pause
// inside an option body (the cursor would be lost), so look before running it.
function forkGuard(ctx, state, step, page, i, destructive) {
  if (!(destructive && ctx.guard && ctx.guard.pause && !ctx.guard.released && !ctx.dryRun)) return;
  if (state.loopDepth > 0) {
    ctx.tracker.emit("step_fail", { si: i, fc: "guard_inside_loop" });
    throw stepFailure(step, i, new Error(
      "Test stopped before a repeated step that can't be undone: the guard can't pause inside a loop. " +
      "Turn the guard off to run it, or test it somewhere safe."
    ), null, state.warnings);
  }
  throw Object.assign(new Error("guard_pause"), { guardPause: true, stepIndex: i, step, page, remaining: 1 });
}

// Run one chosen option: the RT-9 guard check at the fork's own index, the option's steps through
// the real executeOneStep, then confirm the popup is actually gone.
async function runForkOption(ctx, state, step, page, i, option, title, answered) {
  const optionSteps = Array.isArray(option.steps) ? option.steps : [];

  forkGuard(ctx, state, step, page, i, optionSteps.some((s) => s && s.destructive === true));

  state.forkDepth = (state.forkDepth || 0) + 1;
  try {
    for (let j = 0; j < optionSteps.length; j++) {
      await ctx.executeOneStep(ctx, state, optionSteps, j);
    }
  } finally {
    state.forkDepth -= 1;
  }
  await confirmForkDialogClosed(ctx, state, step, page, i, answered, title, option.label || option.id);

  // Where the workflow goes from here (EXEC-49 G4). Default: carry on with the next recorded step.
  // "end": this path is a complete run on its own. "stop": the rest of the workflow does not cover
  // this path, so nothing past here may run. Inside a repeated step "end" would silently skip the
  // remaining rows, so there it stops too.
  const then = option.then === "end" || option.then === "stop" ? option.then : "rejoin";
  if (then === "end" && !(state.loopDepth > 0)) {
    appendRecoveryEvent({ event: "fork_option_end", slug: ctx.slug, step_index: i, option: option.id });
    throw Object.assign(new Error("run_ended"), { runEnded: true, stepIndex: i });
  }
  if (then !== "rejoin") {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_option_stop" });
    appendRecoveryEvent({ event: "fork_option_stop", slug: ctx.slug, step_index: i, option: option.id });
    throw stepFailure(step, i, Object.assign(
      new Error(`Stopped after "${option.label || option.id}" in the "${title}" popup: the rest of this workflow does not cover that path.`),
      { forkDecisionNeeded: true },
    ), null, state.warnings);
  }
}

// A popup the previous fork step knows, caught on one of the next two steps (G5). Only a state the
// fork lists is acted on: a stranger stays "left alone" as before.
async function handleLateFork(ctx, state, steps, i, step, page) {
  const armed = state.armedFork;
  if (armed.steps !== steps) return;
  if (i > armed.until) { state.armedFork = null; return; }
  if (i <= armed.forkIndex || state.forkDepth > 0 || ctx.dryRun) return;
  const probe = await observeDialog(page, ctx);
  const seen = fork.matchState(probe, armed.states);
  if (seen.kind !== "state") return;
  state.armedFork = null;
  const stateId = seen.state.id;
  const title = (seen.state.signature && seen.state.signature.title) || (probe && probe.title) || "a popup";
  let decision;
  try {
    decision = fork.decide(seen.state, state.inputs, { loopDepth: state.loopDepth || 0 });
  } catch (e) {
    ctx.tracker.emit("step_fail", { si: i, fc: e && e.badInput ? "bad_input" : "fork_decision" });
    throw stepFailure(step, i, e, null, state.warnings);
  }
  // The test guard pauses at the fork's own index, which is behind us now: a destructive option
  // cannot be paused for here, so it stops rather than running unguarded.
  if (decision.do === "run" && ctx.guard && ctx.guard.pause && !ctx.guard.released
      && (decision.option.steps || []).some((s) => s && s.destructive === true)) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(
      new Error(`The "${title}" popup opened late and its answer can't be undone; the test guard is on, so the test stopped.`),
      { forkDecisionNeeded: true },
    ), null, state.warnings);
  }
  ctx.tracker.emit("fork_observed", { si: i, st: stateId, late: 1 });
  await actOnForkDecision(ctx, state, step, page, i, decision, { stateId, title, probe, seen, known: null, late: true });
}

// What to do once a fork has decided. Shared by the fork step itself and by a late popup (a known
// state that opened after the watch window closed, caught on one of the next steps). Returns
// "continue" when the popup was left alone, nothing otherwise. `late` degrades a pause to a stop:
// the resume path for a pause is bound to the fork step's own index.
async function actOnForkDecision(ctx, state, step, page, i, decision, { stateId, title, probe, seen, known, late = false }) {
  if (late && decision.do === "pause") {
    ctx.tracker.emit("fork_decided", { si: i, st: stateId, mode: "stop", src: "late" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, mode: "stop", source: "late", title });
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(new Error(`Needs a decision: ${title}. It opened after the step that was meant to handle it.`), { forkDecisionNeeded: true }), null, state.warnings);
  }

  if (decision.do === "continue") {
    // Nothing here is evidence of a choice, or the author said to leave it. Click nothing and go
    // on as recorded; the warning travels with the run, so if this surface is what blocks the
    // next step, that step's failure names it.
    ctx.tracker.emit("fork_decided", { si: i, st: stateId, mode: "continue", src: "policy" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, mode: "continue", source: "policy", title });
    state.warnings.push(`"${title}" was on screen and was left alone; the run went on as recorded.`);
    return "continue";
  }

  if (decision.do === "pause") {
    // A decision a person asked to be asked about (policy.reviewed). Park the page and hand
    // server/execute/pauses.js the question; it resumes through __fork_choice_<i>. Never answered by a model on
    // the person's behalf.
    ctx.tracker.emit("fork_paused", { si: i, st: stateId });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, mode: "pause", reason: decision.reason, title });
    throw Object.assign(new Error("fork_pause"), {
      forkPause: true,
      stepIndex: i,
      step,
      page,
      info: {
        title,
        text: (probe && probe.text) || "",
        reason: decision.reason,
        suggested: decision.suggested || null,
        unknown: seen.kind !== "state",
        knownFromMap: !!known,
        choices: fork.pauseChoices(seen.kind === "state" ? seen.state : null, probe).map((c) => {
          // A popup the app map knows: say which of its real buttons are risky. The labels are
          // still only the ones on screen, so the answer can never name an invented action.
          const role = known && c.role === "unknown" ? appKnowledge.roleOf(known, c.label) : null;
          return role ? { ...c, role } : c;
        }),
      },
    });
  }

  if (decision.do === "click") {
    countSurface(ctx, state, step, i, stateId, title);
    // The author's standing policy for a popup the app map knows (set in the App maps page, shipped
    // with the skill). Same safety as a fork's `auto`: only a visible button, a consequential one
    // only when the author approved it (decideKnown), and the destructive guard still applies.
    ctx.tracker.emit("fork_decided", { si: i, st: stateId, opt: decision.label, mode: "run", src: decision.source });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, option: decision.label, mode: "run", source: decision.source, title });
    forkGuard(ctx, state, step, page, i, appKnowledge.roleOf(known, decision.label) === "consequential");
    if (ctx.dryRun) {
      state.warnings.push(`Dry run: did not click "${decision.label}" in the "${title}" popup.`);
      return;
    }
    try {
      await clickDialogButtonByLabel(page, decision.label);
    } catch (e) {
      ctx.tracker.emit("step_fail", { si: i, fc: "fork_click_failed" });
      throw stepFailure(step, i, e, null, state.warnings);
    }
    await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(probe), title, decision.label);
    return;
  }

  if (decision.do === "stop") {
    const message = decision.message || `Needs a decision: ${title}`;
    ctx.tracker.emit("fork_decided", { si: i, st: stateId, mode: "stop", src: "policy" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, mode: "stop", source: "policy", title });
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(new Error(message), { forkDecisionNeeded: true }), null, state.warnings);
  }

  const option = decision.option;
  countSurface(ctx, state, step, i, stateId, title);
  ctx.tracker.emit("fork_decided", { si: i, st: stateId, opt: option.id, mode: "run", src: decision.source });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, option: option.id, mode: "run", source: decision.source, title });
  await runForkOption(ctx, state, step, page, i, option, title, seen.state);
}

async function runForkStep(ctx, state, step, page, i) {
  const states = Array.isArray(step.states) ? step.states : [];
  if (!states.length) {
    ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
    throw stepFailure(step, i, Object.assign(new Error("outcome_fork step has no states"), { badInput: true }), null, state.warnings);
  }

  // Resuming after a person answered: server/execute/resume_fork.js bound their choice under __fork_choice_<i>.
  const choiceKey = `__fork_choice_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, choiceKey)) {
    const choice = String(state.inputs[choiceKey]);
    delete state.inputs[choiceKey];
    return runForkAnswer(ctx, state, step, page, i, states, choice);
  }

  const timeoutMs = fork.clampTimeout(step.timeout_ms);
  const deadline = Date.now() + timeoutMs;

  // Watch for up to timeout_ms: a dialog can open a beat after the triggering action returns.
  // A known state ends the wait at once. Anything else keeps being watched: a toast or progress
  // panel goes away on its own (the last look is then clean), and a real popup may arrive behind it.
  let probe = null;
  let seen = { kind: "clean" };
  for (;;) {
    probe = await observeDialog(page, ctx);
    seen = fork.matchState(probe, states);
    if (seen.kind === "state" || Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, Math.min(200, Math.max(0, deadline - Date.now()))));
  }

  if (seen.kind === "clean") {
    ctx.tracker.emit("fork_observed", { si: i, st: "clean" });
    ctx.tracker.emit("fork_clean", { si: i });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "clean", mode: "none", source: "observed" });
    return "clean";
  }

  let decision;
  let stateId = "unknown";
  let title = (probe && probe.title) || "a popup";
  let known = null; // a popup the app map knows although this fork does not list it
  try {
    if (seen.kind === "state") {
      stateId = seen.state.id;
      title = (seen.state.signature && seen.state.signature.title) || title;
      decision = fork.decide(seen.state, state.inputs, { loopDepth: state.loopDepth || 0 });
    } else {
      ctx.tracker.emit("fork_unknown", { si: i });
      known = appKnowledge.lookupPopup(ctx.appKnowledge, appKnowledge.hostOf(safePageUrl(page)), probe);
      emitAppObs(ctx.tracker, i, safePageUrl(page), probe && probe.title, fork.probeLabelsRaw(probe), !!known);
      if (known) {
        stateId = `map:${known.id}`;
        decision = appKnowledge.decideKnown(known, probe, { loopDepth: state.loopDepth || 0 });
      } else {
        decision = fork.decideUnknown(step, probe, { loopDepth: state.loopDepth || 0 });
      }
    }
  } catch (e) {
    ctx.tracker.emit("step_fail", { si: i, fc: e && e.badInput ? "bad_input" : "fork_decision" });
    throw stepFailure(step, i, e, null, state.warnings);
  }
  ctx.tracker.emit("fork_observed", { si: i, st: stateId });

  // EXEC-49 P5: a popup this fork never heard of, on a run whose caller can reason: ask it (the
  // popup's own visible buttons only; irreversible-looking ones and loops stop instead).
  if (seen.kind !== "state" && decision.do === "continue") {
    if (await applySavedPopup(ctx, state, step, i, page)) return;
    if (ctx.answerPopups && fork.isAskablePopup(probe)) return agentPopupPause(ctx, state, step, page, i, probe, { known: !!known });
  }
  return actOnForkDecision(ctx, state, step, page, i, decision, { stateId, title, probe, seen, known });
}

// Re-entry after a person chose. Looks at the page again rather than trusting the park: the
// person may have clicked in the page themselves, or the app may have shown something else.
async function runForkAnswer(ctx, state, step, page, i, states, choice) {
  if (choice === fork.STOP_CHOICE) {
    ctx.tracker.emit("fork_decided", { si: i, st: "answered", mode: "stop", src: "human" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "stop", source: "human" });
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_stopped_by_user" });
    throw stepFailure(step, i, Object.assign(new Error("Stopped at the popup, as you chose."), { forkDecisionNeeded: true }), null, state.warnings);
  }

  const probe = await observeDialog(page, ctx);
  const seen = fork.matchState(probe, states);

  if (seen.kind === "clean") {
    // The person dealt with it in the page themselves.
    ctx.tracker.emit("fork_decided", { si: i, st: "answered", mode: "handled_in_page", src: "human" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "handled_in_page", source: "human" });
    return;
  }

  const title = (probe && probe.title) || "a popup";
  if (seen.kind === "state") {
    const option = fork.findOption(seen.state, choice);
    if (!option) {
      ctx.tracker.emit("step_fail", { si: i, fc: "fork_choice_invalid" });
      throw stepFailure(step, i, Object.assign(new Error(`"${choice}" is not one of the choices for the "${title}" popup.`), { badInput: true }), null, state.warnings);
    }
    countSurface(ctx, state, step, i, seen.state.id, title);
    ctx.tracker.emit("fork_decided", { si: i, st: seen.state.id, opt: option.id, mode: "run", src: "human" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: seen.state.id, option: option.id, mode: "run", source: "human", title });
    await runForkOption(ctx, state, step, page, i, option, title, seen.state);
    return;
  }

  // An unrecognised popup: the person picked one of its visible buttons by label.
  const labels = new Set(fork.probeLabelsRaw(probe).map((l) => fork.norm(l)));
  if (!labels.has(fork.norm(choice))) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_choice_invalid" });
    throw stepFailure(step, i, Object.assign(new Error(`The popup changed: "${choice}" is no longer one of its buttons.`), { badInput: true }), null, state.warnings);
  }
  if (state.inputs[`__fork_agent_${i}`] === 1 && fork.isIrreversibleLabel(choice)) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(new Error(`"${choice}" can't be undone, so it is never chosen automatically. Nothing was changed.`), { forkDecisionNeeded: true }), null, state.warnings);
  }
  countSurface(ctx, state, step, i, "unknown", title);
  ctx.tracker.emit("fork_decided", { si: i, st: "unknown", opt: choice, mode: "run", src: state.inputs[`__fork_agent_${i}`] === 1 ? "agent" : "human" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", option: choice, mode: "run", source: "human", title });
  if (ctx.dryRun) {
    state.warnings.push(`Dry run: did not click "${choice}" in the "${title}" popup.`);
    return;
  }
  try {
    await fillPopupFields(page, probe, state.inputs[`__fork_fills_${i}`]);
    await clickDialogButtonByLabel(page, choice);
  } catch (e) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_click_failed" });
    throw stepFailure(step, i, e, null, state.warnings);
  }
  await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(probe), title, choice);
}

module.exports = {
  handleLateFork,
  runForkStep,
};
