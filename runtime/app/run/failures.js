"use strict";
// Step failure errors: the one shape every failed step is raised in, the page-size messages,
// and the stops for an unexpected alert or an unconfirmed risky step.

const { plainCause } = require("../errors");
const { appendRecoveryEvent } = require("../recovery/recovery_log");
const { alertFault, faultMessage } = require("../proof/fault_classify");
const proof = require("../proof/proof");

// Shared by Build Studio and Conxa Execute, so it names neither app and does not say "test".
const PAGE_SIZE_MESSAGE = "The browser is not showing the page at its normal size, so a click could land in the wrong place and this step could not be trusted. If the window is minimized, bring it back, then run it again.";

// A minimized (or hidden) window leaves the page no size at all: say how to bring it back.
const PAGE_HIDDEN_MESSAGE = "The window showing this run's browser is minimized or hidden, so the page could not be shown and this step could not be trusted. Bring the window back and run it again.";

function stepFailure(step, stepIndex, cause, preShot, warnings) {
  // Shaped once here (the single funnel every step failure passes through) rather than at each
  // of the 5 places downstream that interpolate err.message into a response — see errors.js.
  // rawMessage keeps the original text (with Playwright's "Call log:" trace) for evidence/logs;
  // err.message itself is now "<plain summary> (<technical detail>)", never the raw dump.
  const rawMessage = cause && cause.message ? cause.message : String(cause);
  const { summary, detail } = plainCause(cause instanceof Error ? cause : new Error(rawMessage));
  const err = new Error(`Step ${stepIndex + 1} (${step.type}) failed: ${summary}${detail ? ` (${detail})` : ""}`);
  err.rawMessage = rawMessage;
  err.failedAt = stepIndex;
  err.failedStep = step;
  err.preShot = preShot;
  // EXEC-36/BUILD-28(a) — plain-language drift/environment-mismatch warnings accumulated over
  // the run so far, so a run that fails BECAUSE of one says so instead of reporting an ordinary
  // selector/timing failure. See server/execute/failed.js/failure_response.js for where these surface.
  if (Array.isArray(warnings) && warnings.length) err.warnings = warnings.slice();
  // `cause` (primaryErr) carries fields the caller needs but that this wrapper Error previously
  // dropped — earlyDomSnapshot silently never reached _buildFailureResponse, so its "prefer the
  // failure-moment snapshot" comment was dead code; verifyResults/override-validation details
  // were similarly lost.
  if (cause) {
    if (Array.isArray(cause.earlyDomSnapshot)) err.earlyDomSnapshot = cause.earlyDomSnapshot;
    if (cause.verifyFail) {
      err.verifyFail = true;
      err.verifyResults = cause.verifyResults;
    }
    if (cause.overrideValidationFailed) {
      err.overrideValidationFailed = true;
      err.overrideReason = cause.overrideReason;
      err.overrideCandidates = cause.overrideCandidates;
    }
    // EXEC-24: the recovery cascade refused to act again because an earlier attempt may
    // already have taken effect. The agent tier needs to know that before it reasons about a
    // page whose state it cannot otherwise account for; a destructive step fails closed on it.
    if (cause.actionMayHaveTakenEffect) err.actionMayHaveTakenEffect = true;
    if (cause.recoveryHaltReason) err.recoveryHaltReason = cause.recoveryHaltReason;
    if (cause.destructiveHalt) err.destructiveHalt = true;
    if (cause.frameNotFound) err.frameNotFound = true;
    // Dropped here until now, so the class of a find-failure was lost before it reached the evidence.
    if (cause.ambiguous) err.ambiguous = true;
    if (cause.resolveMiss) err.resolveMiss = true;
    if (cause.notANumber) err.notANumber = true;
    if (cause.rowFound) err.rowFound = true;
    if (Array.isArray(cause.signalCounts)) err.signalCounts = cause.signalCounts;
    if (Array.isArray(cause.ambiguousCandidates)) err.ambiguousCandidates = cause.ambiguousCandidates;
    if (cause.entityNotFound) err.entityNotFound = true;
    if (cause.entityAbsent) err.entityAbsent = true;
    if (cause.tabNotFound) err.tabNotFound = true;
    if (cause.failedPage) err.failedPage = cause.failedPage;
    // EXEC-30: Tier A's known-pattern ladder saw an INTERCEPTED failure and cleared nothing —
    // tell the agent tier this looks like an unrecognized overlay, not a plain missing element.
    if (cause.unknownOverlay) err.unknownOverlay = true;
    // Deliberate stops, not exhausted recovery: without these flags the wrapper looked like an
    // ordinary selector failure, so server/execute/failed.js parked it and handed it to an armed Tier B round.
    if (cause.forkDecisionNeeded) err.forkDecisionNeeded = true;
    if (cause.badInput) err.badInput = true;
    if (Array.isArray(cause.tiedLabels)) err.tiedLabels = cause.tiedLabels;
    if (cause.shownValue) err.shownValue = true;
    if (cause.elementDoubt) { err.elementDoubt = true; err.doubt = cause.doubt; }
    if (cause.fileNotDownloaded) err.fileNotDownloaded = true;
    if (cause.agentSpanRefused) err.agentSpanRefused = cause.agentSpanRefused;
    if (cause.handoverFailed) err.handoverFailed = true;
    if (cause.handoverTimedOut) err.handoverTimedOut = true;
    if (cause.fault) {
      err.fault = true;
      err.faultKind = cause.faultKind;
    }
    if (cause.decisionDialog) err.decisionDialog = cause.decisionDialog;
    if (cause.signInPopup) err.signInPopup = true;
    if (cause.leftOpenSurface) err.leftOpenSurface = cause.leftOpenSurface;
  }
  return err;
}

// Steps that answer a popup the step before them opened: a native dialog waiting for one of them is expected.
const POPUP_OWNERS = new Set(["dialog_accept", "dialog_dismiss", "outcome_fork"]);

// A native alert() no step answers (the recording never saw it): the app said something mid-run ("Session expired").
// It is taken off the queue, closed with its only button (an alert asks nothing, so closing it decides nothing) and
// returned as a fault quoting it. Null when none is waiting or `owner` (the step that would answer it) is a popup step.
// A confirm() or prompt() is a question and is never answered here.
function unexpectedAlert(ctx, owner) {
  if (owner && POPUP_OWNERS.has(owner.type)) return null;
  const q = ctx && Array.isArray(ctx.dialogQueue) ? ctx.dialogQueue : null;
  const at = q ? q.findIndex((d) => d && typeof d.type === "function" && d.type() === "alert") : -1;
  if (at < 0) return null;
  const [d] = q.splice(at, 1);
  Promise.resolve().then(() => d.accept()).catch(() => {}); // already closed (an Electron view closes it itself)
  return alertFault(typeof d.message === "function" ? d.message() : "");
}

// Ends the run on an unexpected alert. The action already ran, so the failure never enters recovery (a re-click could
// do the work twice): `completionGate` sends it straight out, like every other after-the-action stop.
function failOnUnexpectedAlert(ctx, state, step, i, owner, preShot) {
  const f = unexpectedAlert(ctx, owner);
  if (!f) return;
  ctx.tracker.emit("step_fail", { si: i, fc: `fault_${f.kind}` });
  appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: f.kind, source: "alert" });
  const cause = Object.assign(new Error(faultMessage(f)), { fault: true, faultKind: f.kind, actionMayHaveTakenEffect: true });
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}

// The run stops here: step `i` ran, and nothing confirmed it finished.
function unconfirmedStop(ctx, state, step, i, preShot, more = "") {
  state.proof.stopped = { index: i };
  ctx.tracker.emit("step_fail", { si: i, fc: "couldnt_confirm" });
  const cause = Object.assign(
    new Error(`${proof.unconfirmedNote(step, i)} It ran, but nothing confirmed it finished, so the run stopped instead of reporting success. `
      + `Check it before running this again.${more}`),
    { fault: true, faultKind: "unconfirmed", actionMayHaveTakenEffect: true },
  );
  return Object.assign(stepFailure(step, i, cause, preShot, state.warnings), {
    completionGate: true,
    couldntConfirm: true,
    proof: { steps: state.proof.steps.slice(), notes: state.proof.notes.slice() },
  });
}

module.exports = {
  PAGE_SIZE_MESSAGE,
  PAGE_HIDDEN_MESSAGE,
  stepFailure,
  POPUP_OWNERS,
  unexpectedAlert,
  failOnUnexpectedAlert,
  unconfirmedStop,
};
