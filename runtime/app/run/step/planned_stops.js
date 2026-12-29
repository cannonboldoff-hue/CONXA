"use strict";
// The planned pauses before a step: the guard before an irreversible one, and stopBefore.

const { stepFailure } = require("../failures");

function stopIfPlanned(s) {
  const { ctx, state, steps, i, step, page } = s;
  // RT-9 — Studio-only test guard. A caller that passes `_pause_before_irreversible` asks the run to
  // stop, parked on the live page, BEFORE the first step the compiler marked `destructive` (send,
  // submit, pay, delete, publish). It resumes only when the caller says so (`_guard_release`), which
  // releases every later destructive step in the run at once. Like agent_span it is a planned pause,
  // not a failure and not recovery: it never touches recovery_stage.js or retry_budget.js, and with
  // no `guard` on ctx (every customer run, every MCP caller) this block is inert. A dry run already
  // withholds destructive steps, so the guard has nothing to do there.
  // A step the person already answered "just go ahead" for (`guard.skip`, by source_step_key) is not paused before.
  if (ctx.guard && ctx.guard.pause && !ctx.guard.released && !ctx.dryRun && step.destructive === true
      && step.run_without_asking !== true // the author answered "No, just go ahead" for this step (in the pack)
      && !(Array.isArray(ctx.guard.skip) && step.source_step_key && ctx.guard.skip.includes(step.source_step_key))) {
    if (state.loopDepth === 1 && !state.forkDepth && state.loopCursor) {
      // Inside a for_each body the pause carries the loop's row cursor, so the resume continues AT
      // this row and step instead of restarting the loop. `stepIndex` is the loop's own index: that is
      // what the caller resumes from.
      const remaining = steps.slice(i).filter((s) => s && s.destructive === true).length;
      throw Object.assign(new Error("guard_pause"), {
        guardPause: true, stepIndex: state.loopCursor.stepIndex, step, page, remaining,
        loop: { ...state.loopCursor, bodyIndex: i },
      });
    }
    if (state.loopDepth > 0 || state.forkDepth > 0) {
      // A nested loop or an outcome-fork option has no single row cursor to resume from, so fail
      // closed rather than run an irreversible step unguarded (the fork checks its chosen option
      // BEFORE running it, so reaching here means a destructive step nested deeper than it looked).
      ctx.tracker.emit("step_fail", { si: i, fc: "guard_inside_loop" });
      throw stepFailure(step, i, new Error(
        "Test stopped before a repeated or conditional step that can't be undone: the guard can't pause inside a loop or a popup choice. " +
        "Turn the guard off to run it, or test it somewhere safe."
      ), null, state.warnings);
    }
    const remaining = steps.slice(i).filter((s) => s && s.destructive === true).length;
    throw Object.assign(new Error("guard_pause"), { guardPause: true, stepIndex: i, step, page, remaining });
  }

  // Studio-only: stop, parked on the live page, BEFORE a named step. Used to replay a workflow up to
  // step N-1 and hand the page to the recorder for re-recording from N (a segment). Same park as the
  // guard above, same rule about loops and popup choices (no row cursor to resume from).
  if (ctx.stopBefore !== undefined && ctx.stopBefore === i && !ctx.dryRun) {
    if (state.loopDepth > 0 || state.forkDepth > 0) {
      ctx.tracker.emit("step_fail", { si: i, fc: "guard_inside_loop" });
      throw stepFailure(step, i, new Error("Can't stop inside a repeated or conditional step: pick the step that starts the loop instead."), null, state.warnings);
    }
    throw Object.assign(new Error("guard_pause"), { guardPause: true, stepIndex: i, step, page, remaining: 0, stopBefore: true });
  }
}

module.exports = {
  stopIfPlanned,
};
