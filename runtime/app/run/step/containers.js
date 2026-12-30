"use strict";
// Steps that run other steps (for_each, call_workflow, branches, popup forks), and the dry run's withheld step.

const { mapErrorToCode } = require("../../tracker");
const { captureEarlyDomSnapshot, resolveStep } = require("../../resolution");
const { stepFailure } = require("../failures");
const { runForkStep } = require("../fork_step");
const { runCallWorkflowStep, runForEachStep, runVariantBranchStep } = require("../nested_steps");
const { DONE, stepDone } = require("./done");

async function runContainer(s) {
  const { ctx, state, steps, i, step, page } = s;
  // EXEC-38 — "for each row, do steps A-C". Runs its body through THIS SAME function (recovery,
  // GATE/VERIFY, tab resolution, dry-run's destructive-skip — all of it, for free), which is
  // exactly why executeOneStep was extracted out of a flat loop in the first place. See
  // runForEachStep in nested_steps.js.
  // "for_each_rows" is the same loop with a table of values per row. It is its own step type so an engine that does
  // not know it refuses the step ("Unrecognized step type") instead of looping over text and saying Done.
  if (step.type === "for_each" || step.type === "for_each_rows") {
    await runForEachStep(ctx, state, step, page, i);
    stepDone(state, step, page);
    return DONE;
  }

  // Run another installed workflow's steps here ("call another workflow"). Like for_each it re-enters
  // THIS function for every step, so tabs, recovery, GATE/VERIFY and dry-run all apply unchanged. See
  // call_workflow.js for everything checked before the run started, and runCallWorkflowStep in nested_steps.js.
  if (step.type === "call_workflow") {
    await runCallWorkflowStep(ctx, state, step, page, i);
    stepDone(state, step, page);
    return DONE;
  }

  // Outcome fork — "after the previous action the app is in one of several known states". Like
  // for_each it runs its chosen option through THIS SAME function, so the option's steps get tab
  // resolution, GATE/VERIFY, recovery and dry-run's destructive-skip, unlike a best-effort
  // runBranchBody. See fork.js and runForkStep in fork_step.js.
  // A variant branch ("record another way from here"): a wait_for_one_of marked `flow` whose options
  // are whole ways the rest of the workflow can go. Unlike a cookie-banner branch, the chosen body is
  // real workflow, so it runs through THIS function too (recovery, GATE/VERIFY, tabs) and a failure
  // inside it fails the run instead of being swallowed. See runVariantBranchStep.
  if (step.type === "wait_for_one_of" && step.flow === true) {
    await runVariantBranchStep(ctx, state, step, page, i);
    stepDone(state, step, page);
    return DONE;
  }

  if (step.type === "outcome_fork") {
    const outcome = await runForkStep(ctx, state, step, page, i);
    // A popup can open after the watch window closed. For the next two steps of this same list, a
    // popup this fork knows is still its popup, not a stranger blocking the click (EXEC-49 G5).
    // Never in a dry run (nothing was closed, so it would be handled twice) or inside an option body.
    state.armedFork = (outcome === "clean" || outcome === "continue") && !ctx.dryRun && !state.forkDepth
      ? { steps, forkIndex: i, until: i + 2, states: step.states }
      : null;
    stepDone(state, step, page);
    return DONE;
  }
}

async function skipInDryRun(s) {
  const { ctx, state, i, step, page } = s;
  // PROD-3-DRYRUN — the one committing action a dry run withholds. Still RESOLVES the step
  // (proves the target is actually findable, the same signal a real run would need) but never
  // dispatches the handler or verifies a post-condition that couldn't have happened. Kept in
  // the loop rather than threaded through every handler — the smallest diff that can never
  // half-execute an action by accident. A resolve failure is a real failure (fail closed: a
  // dry run that can't even find its committing step's target is not a clean preview).
  if (ctx.dryRun && (step.destructive === true || step.consequence_unknown === true)) {
    let resolveErr = null;
    try {
      await resolveStep(page, step, state.inputs);
    } catch (e) {
      resolveErr = e;
    }
    if (resolveErr) {
      resolveErr.earlyDomSnapshot = await captureEarlyDomSnapshot(page, step, state.inputs);
      resolveErr.failedPage = page;
      ctx.tracker.emit("step_fail", { si: i, fc: mapErrorToCode(resolveErr) });
      throw stepFailure(step, i, resolveErr, null, state.warnings);
    }
    state.dryRunSkipped.push({ index: i, intent: step.intent || step.type });
    ctx.tracker.emit("dry_run_skip", { si: i });
    stepDone(state, step, page);
    return DONE;
  }
}

module.exports = {
  runContainer,
  skipInDryRun,
};
