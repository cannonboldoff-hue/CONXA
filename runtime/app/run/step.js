"use strict";
// One step of a plan: tab, gates, action, recovery and proof.

const { appendRecoveryEvent, enterStepScope } = require("../recovery/recovery_log");
const { asObject } = require("../step_utils");
const { takePickNote } = require("./step_info");
const { noteSentData } = require("./notebook");
const { DONE, AGAIN } = require("./step/done");
const { applyAnswers } = require("./step/answers");
const { openStepPage } = require("./step/page");
const { stopIfPlanned } = require("./step/planned_stops");
const { resumeStep } = require("./step/resumed");
const { pauseStep } = require("./step/pauses");
const { runContainer, skipInDryRun } = require("./step/containers");
const { prepareAction } = require("./step/prepare");
const { attemptStep } = require("./step/act");
const { refuseStep } = require("./step/refusals");
const { settleRetry } = require("./step/settle");
const { judgeFailure } = require("./step/verdicts");
const { recoverOrFail } = require("./step/recover");

// Executes ONE step against the given `steps` array at index `i`, mutating `state` in place
// (recoveredSteps/hasExecutedStep/prevStepType/prevPage/warnings/dryRunSkipped) and throwing on
// an unrecoverable failure — exactly the per-iteration body the top-level step loop used to
// inline. Extracted so EXEC-38's `for_each` can run its body steps through the SAME machinery
// (tab resolution, dry-run skip, GATE/VERIFY, settle-retry, the full recovery cascade,
// cancellation) instead of the best-effort, no-recovery `runBranchBody` other branch primitives
// use — a loop body doing real work needs the real thing.
//
// `steps`/`i` are explicit parameters (not closed over from an outer `steps`) because a
// for_each body is a DIFFERENT array from the top-level plan; `ctx` carries everything that is
// genuinely constant for the whole run (tabs, watch, dryRun, slug, runCtx, the queues, and the
// tracker/cancelCheck/onStep/onPhase callbacks server/execute/run_skills.js supplied to runPlan).
// The one entry for running a step (top level, loop body, fork option, branch body, called workflow).
// It owns two facts every caller used to have to remember:
//  - WHERE the step is: state.stepPath is the chain of indices from the plan's own list down to this step
//    ([9, 0] = the first step inside step 9's chosen option), so progress and failures can name the
//    top-level step they belong to instead of a body-local number that collides with one.
//  - WHICH PAGE it ran on: any error leaving the step carries that page (`failedPage`), so evidence,
//    sign-in checks and recovery describe the tab that failed, not whichever tab the run started on.
async function executeOneStep(ctx, state, steps, i) {
  const frame = { page: null };
  if (!state.stepPath) state.stepPath = [];
  state.stepPath.push(i);
  if (!state.irreversibleAfter) state.irreversibleAfter = [];
  state.irreversibleAfter.push(steps.slice(i + 1).some((s) => s && s.destructive === true));
  const startedAt = Date.now();
  // Every local log line written while this step runs carries who it belongs to (recovery_log.js).
  const stepNow = steps[i] || {};
  enterStepScope({
    run_id: (ctx.runCtx && ctx.runCtx.runId) || undefined,
    slug: ctx.slug,
    step_index: i,
    ...(stepNow.source_step_key ? { step_key: stepNow.source_step_key } : {}),
  });
  let decision = { outcome: "ok" };
  const sentBefore = ctx.sentDataCount || 0;
  try {
    return await runStepFrame(ctx, state, steps, i, frame);
  } catch (e) {
    decision = { outcome: e && e.guardPause ? "paused" : "failed", reason: e && (e.faultKind || (e.guardPause ? "guard" : e.failureKind)) || undefined };
    if (e && typeof e === "object" && !e.failedPage && frame.page && !(typeof frame.page.isClosed === "function" && frame.page.isClosed())) {
      e.failedPage = frame.page;
    }
    // `failedAt` is the place in the list the step sits in, a loop's own list too; this is the step of the whole plan.
    if (e && typeof e === "object" && e.planStep === undefined) e.planStep = state.stepPath[0];
    throw e;
  } finally {
    if (steps[i] && typeof steps[i] === "object") { delete steps[i]._picked_label; delete steps[i]._pick_answer; delete steps[i]._saved_pick; delete steps[i]._element_answer; delete steps[i]._saved_element; delete steps[i]._doubt; }
    takePickNote(state, asObject(steps[i]), i); // here, so a pick made on a retry or a recovery is said too
    state.stepPath.pop();
    state.irreversibleAfter.pop();
    // The run's own account of the step in one line (RT-17b): how it ended, how long it took, and which tab it ran on
    // (address without query or fragment, so no value from the page is written down). `sent_data`: the step (or a step
    // inside it) sent data to the app, so a run that fails later can say what it already changed (BUILD-100).
    try {
      let tab;
      try { tab = frame.page ? String(frame.page.url()).split(/[?#]/)[0] : undefined; } catch (_) { tab = undefined; }
      noteSentData(ctx, ctx.notebook);
      const sent = (ctx.sentDataCount || 0) > sentBefore ? { sent_data: true } : {};
      appendRecoveryEvent({ event: "step_decision", step_index: i, type: stepNow.type, duration_ms: Date.now() - startedAt, tab, path: state.stepPath.length ? state.stepPath.slice() : undefined, ...decision, ...sent });
    } catch (_) {}
    // How long the whole step took (resolve, act, completion gate, proof). With the "completion" event's own
    // `waited`, it shows where a slow step spent its time (EXEC-61). Nested steps report their own.
    try { ctx.tracker.emit("step_ms", { si: i, ms: Date.now() - startedAt }); } catch (_) {}
  }
}

async function runStepFrame(ctx, state, steps, i, frame) {
  const step = steps[i];
  const stepStartedAt = Date.now(); // a refusal the page reported before this is not this step's fault
  const s = { ctx, state, steps, i, frame, step, stepStartedAt };
  if (applyAnswers(s) === DONE) return;
  await openStepPage(s);
  stopIfPlanned(s);
  if (await resumeStep(s) === DONE) return;
  if (await pauseStep(s) === DONE) return;
  if (await runContainer(s) === DONE) return;
  if (await skipInDryRun(s) === DONE) return;
  await prepareAction(s);
  if (await attemptStep(s) === DONE) return;
  const refused = await refuseStep(s);
  if (refused === AGAIN) return runStepFrame(ctx, state, steps, i, frame);
  if (refused === DONE) return;
  if (await settleRetry(s) === DONE) return;
  if (await judgeFailure(s) === DONE) return;
  if (await recoverOrFail(s) === AGAIN) return runStepFrame(ctx, state, steps, i, frame);
}

module.exports = {
  executeOneStep,
};
