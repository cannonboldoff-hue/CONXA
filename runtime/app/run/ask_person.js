"use strict";
// Asking the person who is watching: popup pauses, which option or element, and hand-over.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const popupMemory = require("../popups/popup_memory");
const { normLabel } = require("../popups/choice");
const { asArray } = require("../step_utils");
const handover = require("../runs/handover");
const { stepFailure } = require("./failures");
const { stepKeyOf } = require("./step_info");

// One hand-over wait for both places that ask a person (the hand-over step and on_missing "ask"): arm,
// then wait for the person's signal, Stop, or the in-call window, whichever comes first. Returns
// { winner } when the person signalled (listeners already closed) or { armed } when the window ran out
// and the caller may park it. Stop closes the listeners and throws `cancelled`. A wait that cannot be
// parked (inside a repeated or conditional step, which has no single row to resume at, or in Studio's
// test, which waits inside the call instead) ends the run in plain words rather than leaving a park.
async function waitForPerson(ctx, state, step, i, page) {
  const armed = await handover.arm(ctx.context, page, step, ctx.runCtx && ctx.runCtx.runId, ctx);
  // The app hears of it now, not when this wait is over two minutes later (PG-47). A hand-over step said so as it started.
  const top = state.stepPath[0];
  if (step.waitFor && ctx.onPhase) ctx.onPhase(`step_${top}_handover_start`, { step: top, waiting: step.waitFor });
  let timer;
  let poll;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), handover.HANDOVER_INCALL_MS); });
  const stopped = new Promise((_, reject) => {
    if (!ctx.cancelCheck) return;
    poll = setInterval(() => {
      if (ctx.cancelCheck()) reject(Object.assign(new Error("Execution cancelled"), { cancelled: true }));
    }, 100);
  });
  stopped.catch(() => {});
  let winner;
  try {
    winner = await Promise.race([armed.signal, timeout, stopped]);
  } catch (e) {
    await armed.disarm();
    throw e;
  } finally {
    clearTimeout(timer);
    clearInterval(poll);
  }
  if (winner) {
    await armed.disarm();
    if (step.waitFor && ctx.onStep) ctx.onStep(top, { path: [top] }); // the step's own line again
    if (armed.notKept()) state.warnings.push(armed.notKept());
    return { winner, didStep: armed.didStep() };
  }
  const nested = state.loopDepth > 0 || state.forkDepth > 0;
  if (!nested && !handover.noPark()) return { armed };
  await armed.disarm();
  ctx.tracker.emit("step_fail", { si: i, fc: "handover_timeout" });
  const secs = Math.max(1, Math.round(handover.HANDOVER_INCALL_MS / 1000));
  throw stepFailure(step, i, Object.assign(new Error(
    `Nobody pressed Done within ${secs >= 120 ? `${Math.round(secs / 60)} minutes` : `${secs} seconds`}, so the run stopped at this step. Nothing after it ran.` +
    (nested ? " A hand-over inside a repeated or conditional step can't wait longer." : "")
  ), { handoverFailed: true, handoverTimedOut: true }), null, state.warnings);
}

// EXEC-49 P5 -- an UNRECORDED popup that asks a question, on a run whose caller can reason (an MCP
// client, or Build Studio's test with "let AI answer" on). The run parks and asks that caller to pick
// one of the popup's own visible buttons, deciding from the user's goal and asking the user when unsure.
// Never offered when any button looks irreversible (delete, pay, send, publish...), never inside a
// loop or an option body (a pause there has no cursor to resume from), never in a dry run: those stop.
function agentPopupPause(ctx, state, step, page, i, probe, { acted = false, known = false, baseline = null, personOnly = false } = {}) {
  const title = (probe && probe.title) || "a popup";
  const stop = (why) => {
    ctx.tracker.emit("fork_decided", { si: i, st: "unknown", mode: "stop", src: "agent_gate" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", mode: "stop", source: "agent_gate", title, why });
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(
      new Error(`Needs a decision: ${title}. ${why} Nothing was changed. Tell Conxa in the chat how this popup should be handled.`),
      { forkDecisionNeeded: true },
    ), null, state.warnings);
  };
  if (ctx.dryRun) stop("A dry run does not answer popups.");
  if (state.loopDepth > 0 || state.forkDepth > 0) stop("Nobody can be asked inside a repeated or conditional step.");
  const { choices, blockedBy } = fork.agentPopupChoices(probe);
  if (blockedBy) stop(`It has a button that can't be undone ("${blockedBy}"), so it is never answered automatically.`);
  ctx.tracker.emit("fork_paused", { si: i, st: "unknown", src: "agent" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", mode: "pause", reason: "agent_decides", source: "agent", title });
  throw Object.assign(new Error("fork_pause"), {
    forkPause: true,
    stepIndex: i,
    step,
    page,
    // The page as it was before the step's own action: the resume re-checks the step against it, as an unpaused
    // step is (BUILD-117 (4)). Kept on the park only, never sent to the caller.
    stateBaseline: acted ? baseline : null,
    info: {
      title,
      text: (probe && probe.text) || "",
      reason: "agent_decides",
      suggested: null,
      unknown: true,
      knownFromMap: !!known,
      agent: true,
      ...(personOnly ? { personOnly: true } : {}), // a notice or a form in the way: no model closes it, only a person
      acted: !!acted,
      ...(probe && probe.native ? { native: true } : {}), // the page's own OK/Cancel box: answered by run/popup_answer.js, not clicked
      ...(probe && probe.shim ? { shim: true } : {}), // refused in the page (armBoxShim): OK runs the step again with OK armed
      // The popup's text boxes the person may type into, and what identifies it, so the answer can be kept.
      ...(probe && !probe.native ? { fields: asArray(probe.fields), signature: popupMemory.signatureOf(probe), stepKey: stepKeyOf(step, i) } : {}),
      stepIntent: step.intent || step.type || "",
      choices,
    },
  });
}

// Ask if watched, stop if not (owner 2026-12-05, ASK-BELOW-90 2026-12-06): only a run a person is watching, outside
// loops, option bodies and dry runs, never at a step that cannot be undone, and once per step. A step before an
// irreversible one may ask (owner OD-1); the irreversible step itself never asks and never guesses.
function mayAskPerson(ctx, state, step) {
  return !!ctx.answerPopups && !ctx.scheduled && !ctx.dryRun && !(state.loopDepth > 0 || state.forkDepth > 0)
    && step.destructive !== true && step._pick_answer == null && step._element_answer == null;
}

// A pick is not an exact match: it fits two or three options equally well, or the nearest is below ACT_AT_SCORE. A run
// someone is watching asks which one (the pick has not been made, so the page is untouched); every other run stops and
// the ordinary "did not match" failure follows. Throws the pause; returns when it should not ask.
function askWhichOption(ctx, state, step, page, i, err) {
  if (!mayAskPerson(ctx, state, step)) return;
  const near = err.pickNear === true;
  const where = `Step ${i + 1}${step.intent ? ` (${step.intent})` : ""}`;
  ctx.tracker.emit("fork_paused", { si: i, st: "pick", src: near ? "near" : "tie" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "pause", reason: near ? "pick_near" : "pick_tied", source: near ? "near" : "tie" });
  throw Object.assign(new Error("fork_pause"), {
    forkPause: true,
    stepIndex: i,
    step,
    page,
    stateBaseline: null,
    info: {
      title: "Which one did you mean?",
      text: err.pickText ? `${where}: ${err.pickText}${err.noMemory ? "" : "\n\nYour answer is kept for this workflow and used next time."}`
        : `${where}: you asked for "${err.pickAsked}". ${near ? 'The list has no "' + err.pickAsked + '".' : "More than one fits."} Closest first:

Your answer is kept for this workflow and used next time.`,
      noMemory: !!err.noMemory,
      reason: near ? "pick_near" : "pick_tied",
      suggested: null,
      unknown: false,
      pickTie: true,
      pickNear: near,
      asked: String(err.pickAsked),
      stepIntent: step.intent || step.type || "",
      choices: [...err.tiedLabels.map((label) => ({ id: label, label, role: "normal" })),
        { id: fork.STOP_CHOICE, label: "None of these, stop the run", role: "stop" }],
    },
  });
}

// What the run says when it stops at a changed element (nothing was clicked, unless `acted`).
function elementChangedMessage(i, doubt, acted = false) {
  const shown = doubt.candidates.map((c) => `"${c.name}"`).join(" and ");
  return `Step ${i + 1} uses "${doubt.recorded}". The page now shows ${shown} instead${acted ? ". Something was already clicked or typed, so check the app first" : ", so nothing was clicked"}. `
    + "Run it yourself once and choose; Conxa keeps your choice.";
}

// The element this step used has another name on the page now. A watched run asks which of the candidates it is (nothing
// has been clicked); every other run stops. Throws the pause; returns when it should not ask.
function askWhichElement(ctx, state, step, page, i, doubt, maySkip = false) {
  const names = doubt.candidates.map((c) => normLabel(c.name));
  if (!mayAskPerson(ctx, state, step) || names.some((n) => !n) || new Set(names).size < names.length) return;
  // Two items match and none matches are different questions (T-UX-43). A name that came from a run's input is data:
  // its answer is for this run only, never kept and applied to the next one.
  const matching = doubt.candidates.filter((c) => normLabel(c.name).includes(normLabel(doubt.recorded))).length;
  const said = matching >= 2 ? `${matching} items match "${doubt.recorded}". Which one did you mean?`
    : `No item matches "${doubt.recorded}". What the page shows, closest first:`;
  // An answer that names a place on the page is for this step now: kept, it would also answer another step's "Add" (PG-25).
  const data = !!doubt.placed || JSON.stringify((step.identity_bundle || {}).fingerprint || {}).includes("{{");
  ctx.tracker.emit("fork_paused", { si: i, st: "element", src: "changed" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "pause", reason: "element_changed", source: "changed" });
  throw Object.assign(new Error("fork_pause"), {
    forkPause: true,
    stepIndex: i,
    step,
    page,
    stateBaseline: null,
    info: {
      title: "Is this the right one?",
      text: `Step ${i + 1}${step.intent ? ` (${step.intent})` : ""}: ${said}${maySkip ? "\n\nIf this step is already done, skip it. Skipping is for this run only." : ""}${data ? "" : `\n\n${maySkip ? "Any other" : "Your"} answer is kept for this workflow and used next time.`}`,
      noMemory: data,
      reason: "element_changed",
      suggested: null,
      unknown: false,
      pickTie: true,
      element: true,
      asked: String(doubt.recorded),
      stepIntent: step.intent || step.type || "",
      choices: [...doubt.candidates.map(({ name }) => ({ id: name, label: name, role: "normal" })),
        ...(maySkip ? [{ id: fork.SKIP_CHOICE, label: "Skip this step and go on", role: "normal" }] : []),
        { id: fork.STOP_CHOICE, label: "None of these, stop the run", role: "stop" }],
    },
  });
}

const mayHandOver = (ctx, state, step) => !!ctx.context && (ctx.hostOwned || ctx.watch !== false) && mayAskPerson(ctx, state, step);

module.exports = {
  mayAskPerson,
  agentPopupPause,
  askWhichOption,
  askWhichElement,
  elementChangedMessage,
  mayHandOver,
  waitForPerson,
};
