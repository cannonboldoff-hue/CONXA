"use strict";
// Resuming the two pauses that need no answer: the test guard before a step that cannot be undone, and a proof still being waited for.

const { appendRecoveryEvent } = require("../../run");
const _getParkedRecovery    = require("../../recovery/recovery_park").getParked;
const _setParkedRecovery    = require("../../recovery/recovery_park").setParked;
const { err } = require("../replies");
const { GO_ON, endEarly } = require("./end");

async function resumeGuardOrProof(r) {
  // RT-9: resuming a guard pause. Like the hand-over resume in resume_handover.js there is no answer to
  // validate — the caller either releases the held destructive steps (adopt the parked page and
  // run on from the step) or ends the test (the park just times out). A release with no live park
  // is refused outright: restarting on a fresh page would run the irreversible step against a page
  // that is nowhere near where the workflow had got to.
  // (A release that rides along with an agent-span answer — a person's "yes" to a confirm-only
  // span also lets the steps behind it through — is handled by the span resume in resume_span.js, which
  // adopts the span's own park; this block is only for a park the guard itself created.)
  if (r.guardRelease && !r.resumeSpanStep && !r.resumeForkStep && !r.resumeHandoverStep && r.resolved.length === 1 && r.primary.isResume) {
    const guardPark = _getParkedRecovery(r.parkKey);
    if (!guardPark || guardPark.guardStepIndex !== r.primary.resumeFrom) {
      appendRecoveryEvent({ event: "guard_resume_refused", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
      r.runTracker.emit("wf_fail", { dur: Date.now() - r.wfStartAt, fsi: r.primary.resumeFrom, fc: "guard_resume_refused" });
      await endEarly(r);
      return err(
        `The pause before step ${r.primary.resumeFrom + 1} has expired or was never opened. Run the test again ` +
        `to restart it from the beginning.`
      );
    }
    clearTimeout(guardPark.timer);
    _setParkedRecovery(r.parkKey, null);
    r.park = guardPark;
    appendRecoveryEvent({ event: "guard_released", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
  }

  // Proof of Done: the caller is back to check on a step whose work was still running. Adopt the parked page; run.js
  // re-checks that step (it never does it again) and carries on from there.
  if (r.resolved.length === 1 && r.primary.isResume) {
    const proofPark = _getParkedRecovery(r.parkKey);
    if (proofPark && Number.isInteger(proofPark.proofStepIndex) && proofPark.proofStepIndex === r.primary.resumeFrom) {
      clearTimeout(proofPark.timer);
      _setParkedRecovery(r.parkKey, null);
      r.park = proofPark;
      r.primary.inputs[`__proof_recheck_${r.primary.resumeFrom}`] = JSON.stringify(proofPark.proofRecheck || null);
      r.runTracker.emit("proof_resumed", { si: r.primary.resumeFrom });
      appendRecoveryEvent({ event: "proof_park_resumed", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
    }
  }
  return GO_ON;
}

module.exports = { resumeGuardOrProof };
