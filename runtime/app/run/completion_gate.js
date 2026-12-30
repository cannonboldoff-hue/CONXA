"use strict";
// The completion gate: an action that ran is not an action that finished.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const {
  COMPLETION_BUDGET_MS,
  COMPLETION_SHORT_MS,
  NETWORK_GRACE_MS,
  COMPLETION_START_GRACE_MS,
} = require("../run_config");
const { waitForCompletion, completionMessage } = require("../proof/completion");
const proof = require("../proof/proof");
const { capturePreStepSignature, changeProves } = require("../proof/assertions");
const { stepFailure, failOnUnexpectedAlert } = require("./failures");
const { landedAsRecorded } = require("./sign_in");
const { observeDialog, parkAndRecheck } = require("./page_watch");
const { wallAfterStep, stopOnWallAfter } = require("./faults");
const { closeNotebook } = require("./notebook");
const { appSignals } = require("./prove");
const { askAboutBlockingPopup, applySavedPopup } = require("./popups");

// Completion gate (completion.js): "the action ran" is not "the action finished". Called once a step
// has passed its own check, before the run moves on. An upload and the plan's last acting step wait
// for the work to really finish and fail when the app says it did not; every other acting step only
// waits (bounded) for visible progress to clear. The action already happened, so a failure here never
// enters recovery: re-running it could upload or submit twice (callers rethrow `completionGate`).
//
// Returns what the gate found (so proveStep can count it as a check), or null when it did not run.
// "no_sign", "cant_tell" and "still_working" are not failures here: proveStep turns them into a
// verdict, so they are never a silent pass and never a false failure.
async function confirmCompleted(ctx, state, step, i, page, completion, preShot) {
  try {
    return await confirmCompletedInner(ctx, state, step, i, page, completion, preShot);
  } finally {
    // The verdict is in (or the step is failing): stop listening, whatever the outcome.
    if (completion.notebook) closeNotebook(ctx, completion.notebook);
  }
}

function stallAfterMs(step) {
  const t = step && step.validation && step.validation.effect && step.validation.effect.time;
  const s = t && Number(t.stall_after_s);
  return s > 0 ? Math.round(s * 1000) : 0;
}

async function confirmCompletedInner(ctx, state, step, i, page, completion, preShot) {
  const full = proof.effectKind(step) === "upload" || step === ctx.lastActStep;
  const mode = full ? "full" : "short";
  const warn = (text) => { if (text && !state.warnings.includes(text)) state.warnings.push(text); };
  if (!completion.baseline) {
    // The page could not be read before the action, so nothing after it can be measured.
    if (!completion.attempted) return null;
    ctx.tracker.emit("completion", { si: i, mode, st: "cant_tell", waited: 0 });
    return { status: "cant_tell", reason: "no_baseline" };
  }
  const upload = proof.effectKind(step) === "upload";
  const v = await waitForCompletion(page, {
    baseline: completion.baseline,
    sinceMs: completion.sinceMs,
    mode,
    budgetMs: full ? COMPLETION_BUDGET_MS : COMPLETION_SHORT_MS,
    pendingBudgetMs: upload ? COMPLETION_BUDGET_MS : NETWORK_GRACE_MS,
    // An upload's bar is its work: only its own stall time may end the wait, never a fixed-number rule (EXEC-61).
    ...(upload ? { staticBarMs: 0 } : {}),
    startGraceMs: COMPLETION_START_GRACE_MS,
    // The step's own stall time, when the compiler wrote one: an indicator unchanged for that long is not work.
    ...(stallAfterMs(step) ? { stallMs: stallAfterMs(step) } : {}),
    notebook: completion.notebook || null,
    signals: appSignals(ctx, page),
    deadlineAt: ctx.deadlineAt,
    cancelCheck: ctx.cancelCheck,
    dialogQueue: ctx.dialogQueue,
  });
  ctx.tracker.emit("completion", { si: i, mode, st: v.status, waited: v.waitedMs, ...(v.still ? { still: 1 } : {}), ...(v.busyWhat ? { bw: v.busyWhat } : {}) });
  // Same facts on this computer: a 45 s wait after a Drive upload could not be explained from the local logs.
  appendRecoveryEvent({ event: "completion", mode, status: v.status, waited_ms: v.waitedMs, ...(v.reason ? { reason: v.reason } : {}),
    ...(v.still ? { still: true } : {}), ...(v.busyWhat ? { busy_what: v.busyWhat } : {}),
    ...(v.busyText ? { busy_text: String(v.busyText).slice(0, 120) } : {}) }); // page text: local log only, never the tracker
  // LFB-033: the page changed in a way that is more than new words (the state_changed rule; an error line is new words
  // too): something a person could see, even outside a status region. Not proof on its own; proveStep weighs it with the step's own checks.
  if (v.requestOnly && completion.sigBefore && changeProves(completion.sigBefore, await capturePreStepSignature(page).catch(() => null))) {
    v.pageMoved = true;
  }
  warn(v.warning);
  if (v.status === "handoff") {
    // A native alert no later step answers is the app speaking, not a popup to hand on: stop on it.
    if (v.reason === "native_dialog") failOnUnexpectedAlert(ctx, state, step, i, completion.nextStep, preShot);
    // A popup left open by the plan's final step has no next step to answer it: put it to the same
    // rules as any other unrecorded popup. Anywhere else the next step's own popup handling owns it.
    if (v.reason === "decision_popup" && step === ctx.lastStep) await popupLeftBehind(ctx, state, step, i, page, preShot);
    return v;
  }
  if (v.reason === "cancelled") {
    // Cancelled (or out of time) while waiting: stop here, not "Done". Same error the step loop throws.
    throw Object.assign(new Error("Execution cancelled"), { cancelled: true, completionGate: true });
  }
  const deadlineHit = v.status === "still_working" && v.reason === "deadline";
  // "You logged out" on the page this step was recorded landing on is what the step did, not a failure.
  if (v.status === "failed" && v.kind === "auth_expired" && landedAsRecorded(step, page)) return { ...v, status: "done" };
  if (full && v.status !== "failed" && v.status !== "handoff") stopOnWallAfter(ctx, state, step, i, preShot, await wallAfterStep(step, page, completion));
  if (v.status !== "failed" && v.status !== "timed_out" && !(deadlineHit && full)) return v;
  if (deadlineHit && full && !state.loopDepth && !state.forkDepth && !ctx.dryRun) {
    // The work is still going and this call is out of time. Pause instead of failing: the run ends "Submitted.", the
    // page stays parked, and a later call checks on it without doing anything again (a re-check, never a re-run).
    // Inside a loop or a conditional there is no cursor to resume from, so those still fail below.
    state.proof.steps.push({
      index: i,
      ...(step.source_step_key ? { source_step_key: step.source_step_key } : {}),
      intent: step.intent || null, verdict: "still_working", rung: null, required: "completed", checks: [],
    });
    ctx.tracker.emit("proof", { si: i, rung: null, v: "still_working", w: [] });
    throw Object.assign(new Error("proof_pause"), {
      proofPause: true, completionGate: true, stepIndex: i, step, page,
      evidence: v.evidence, openRequests: v.open || [],
      recheck: completion.baseline,
      proof: { steps: state.proof.steps.slice(), notes: state.proof.notes.slice() },
    });
  }
  ctx.tracker.emit("step_fail", { si: i, fc: v.status === "failed" ? "completion_failed" : "completion_timeout" });
  const cause = Object.assign(new Error(completionMessage(v)), {
    fault: true,
    faultKind: v.kind || "unfinished",
    actionMayHaveTakenEffect: true,
  });
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}

// The plan's final step ended with a popup that asks a question and nothing is left to answer it.
// Never answered on anyone's behalf: it goes through the same rules as an unrecorded popup anywhere
// else (put to the MCP client when allowed, otherwise the run stops), and the run is not "Done".
async function popupLeftBehind(ctx, state, step, i, page, preShot) {
  let blocking = await observeDialog(page, ctx);
  if (!blocking || !fork.isBlockingDecision(blocking)) return;
  const after = await parkAndRecheck(page, ctx, blocking);
  if (!after || !fork.isBlockingDecision(after)) {
    // It closed when the pointer moved away, so a hover opened it, not the step. It is not a question for anyone.
    const msg = `A panel ("${blocking.title || "untitled"}") opened where the pointer was resting and closed when the pointer moved away, so it was not treated as a question.`;
    if (!state.warnings.includes(msg)) state.warnings.push(msg);
    return;
  }
  blocking = after;
  try {
    if (await applySavedPopup(ctx, state, step, i, page)) return;
    await askAboutBlockingPopup(ctx, state, step, page, i, { leftBehind: true });
  } catch (e) {
    if (e && typeof e === "object") e.completionGate = true; // the action already ran: never recover into a re-run
    throw e;
  }
  const title = blocking.title || "a popup";
  ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
  const cause = Object.assign(
    new Error(`Needs a decision: ${title}. The last step ended with a popup asking a question that this workflow doesn't answer, `
      + "so the run stopped instead of reporting success. Tell Conxa in the chat how this popup should be handled."),
    {
      forkDecisionNeeded: true, actionMayHaveTakenEffect: true,
      leftOpenSurface: { title: blocking.title || "", buttons: fork.probeLabelsRaw(blocking).slice(0, 8), blocks: blocking.blocks === false ? false : (blocking.blocks === true ? true : null) },
    },
  );
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}

module.exports = {
  confirmCompleted,
};
