"use strict";
// A run that was stopped rather than failed: cancelled or out of time, or no browser session free.

const { EXECUTION_DEADLINE_MS } = require("../settings");
const { err } = require("../replies");
const { GO_ON, closeDown } = require("./end");

async function stopped(r, runErr) {
  // Aborted runs (runPlan threw { cancelled }) come from two sources, both of which tear down
  // immediately and never park (a parked page is only useful for an agent that is still waiting):
  //   1. Deadline watchdog — we stopped *before* the client's request timeout, so the caller is
  //      still listening. Return an actionable failure naming the stalled step so the agent can
  //      verify inputs or resume with step_overrides, instead of the user seeing a silent hang.
  //   2. Client cancel (cancel_execution, or the client timed out first and sent
  //      notifications/cancelled) — the caller is gone, the SDK drops any response; just clean up.
  if (runErr.cancelled) {
    const wasDeadline = r.exec.deadlineExceeded;
    const stalledStep = r.exec.step;
    await closeDown(r);
    // RT-3 follow-up: this run may have given up waiting for a platform host_lock.js was
    // still holding for a sibling run, rather than exceeding the deadline mid-step — say so
    // when that's what happened, so the agent knows to just retry later instead of assuming
    // its own inputs/selectors are at fault.
    const hostWaitNote = runErr.hostLockWait && runErr.hostLockWait.host
      ? ` Still waiting for ${runErr.hostLockWait.host}, in use by another run` +
        `${runErr.hostLockWait.blockerSkill ? ` (${runErr.hostLockWait.blockerSkill})` : ""}.`
      : (runErr.slotWait ? " It was still waiting for another run on this computer to finish." : "");
    if (wasDeadline) {
      const secs = Math.round(EXECUTION_DEADLINE_MS / 1000);
      const stepLabel = stalledStep !== null ? ` at step ${stalledStep + 1}` : "";
      const resumeHint = r.effAgentEnabled && stalledStep !== null && !runErr.hostLockWait
        ? ` If a element moved, inspect the page and call execute_skill again with resume_from: ${stalledStep} and step_overrides.`
        : "";
      return err(
        `Execution stopped after exceeding the ${secs}s time budget${stepLabel}.${hostWaitNote} ` +
        `${runErr.hostLockWait ? "" : "The page never reached the expected state in time — most often the inputs don't match " +
          "what the site returned (e.g. a repository/search term with no results), so the next " +
          "element never appeared. Verify the inputs and retry."}${resumeHint} (run_id: ${r.runId})`
      );
    }
    return err(`Execution cancelled.${hostWaitNote} (run_id: ${r.runId})`);
  }

  // No free browser session (see browser_session.js): not a failure of the skill, and there is
  // nothing to tear down — no browser was handed out. Just release the platform lock.
  if (runErr.sessionsBusy) {
    r.hostRelease?.();
    return err(`${runErr.message} (run_id: ${r.runId})`);
  }
  return GO_ON;
}

module.exports = { stopped };
