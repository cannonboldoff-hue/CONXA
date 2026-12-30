"use strict";
// Resuming a hand-over pause (and a sign-in pause, which shares its park).

const { appendRecoveryEvent } = require("../../run");
const _getParkedRecovery    = require("../../recovery/recovery_park").getParked;
const _setParkedRecovery    = require("../../recovery/recovery_park").setParked;
const { _opensAt, _discardPark } = require("../parks");
const { err } = require("../replies");
const { GO_ON, endEarly } = require("./end");

async function resumeHandover(r) {
  const { args } = r;
  // EXEC-21: resuming a hand-over pause — the human sibling of the agent_span resume in resume_span.js.
  // Two differences from review, both because a hand-over has no structured answer to
  // validate: (1) there is nothing to re-ask for, so a call naming a handover step with no
  // live park just refuses outright, same message shape as an expired review window; (2) page
  // drift is not distrusted here — a hand-over's whole point is letting a person change the
  // page, so no divergence-fingerprint check runs (compare the review resume's `diverged`
  // check in adopt_park.js). run/step/pauses.js's own `revalidate()` call (inside its `handover` interception) is
  // what actually confirms the recorded tab still exists before the next step touches it.
  // The one thing THIS resume must do that review's never needs to: re-acquire the host lock,
  // which the pause-creation branch in pauses.js released for the whole wait — handled in locks.js,
  // gated on `_park.hostRelease == null`, right where the fresh-run branch first acquires it.
  r.resumeHandoverStep = r.resolved.length === 1 && r.primary.isResume
    && r.primary.steps[r.primary.resumeFrom]
    && (r.primary.steps[r.primary.resumeFrom].type === "handover" || r.primary.steps[r.primary.resumeFrom].on_missing === "ask"
      || (_getParkedRecovery(r.parkKey) || {}).handoverStepIndex === r.primary.resumeFrom);
  if (r.resumeHandoverStep) {
    let handoverPark = _getParkedRecovery(r.parkKey);
    // The person signed in on the login page after a sign-in popup: open the stopped page again. A step is never tried
    // on any other page, so when that address does not open the run ends here.
    let _notBack = false;
    if (handoverPark && handoverPark.returnTo) {
      if (handoverPark.armed) await handoverPark.armed.disarm().catch(() => {});
      _notBack = !(await _opensAt(handoverPark.page, handoverPark.returnTo));
      if (_notBack) { await _discardPark(r.parkKey, "not_back"); handoverPark = null; }
    }
    if (!handoverPark) {
      appendRecoveryEvent({ event: "handover_resume_refused", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
      r.runTracker.emit("wf_fail", { dur: Date.now() - r.wfStartAt, fsi: r.primary.resumeFrom, fc: "handover_resume_refused" });
      await endEarly(r);
      return err(_notBack
        ? `The page of step ${r.primary.resumeFrom + 1} did not open again after the sign-in, so the run ended there. Check the app before you run it again.`
        : `The run waited too long for an answer at step ${r.primary.resumeFrom + 1}, so it ended there. ` +
        "Something may already have been done on the page while it waited, so check the app before you run it again."
      );
    }
    clearTimeout(handoverPark.timer);
    _setParkedRecovery(r.parkKey, null);
    // Whichever caller adopts the park first (a signal firing and self-resuming, or an agent
    // explicitly calling resume_from) disarms it exactly once here — the banner/file/http
    // listeners have done their job the moment either path reaches this line.
    if (handoverPark.armed) await handoverPark.armed.disarm().catch(() => {});
    r.park = handoverPark;
    // Either the way is clear and the step is tried again, or the person did the step itself.
    const _did = handoverPark.didStep || !!(handoverPark.armed && handoverPark.armed.didStep());
    if (handoverPark.armed && handoverPark.armed.notKept()) r.primary.inputs.__by_hand_note = handoverPark.armed.notKept();
    r.primary.inputs[`${_did ? "__handover_did_" : "__handover_done_"}${r.primary.resumeFrom}`] = true;
    if (!args._si_resumed) r.primary.inputs.__by_hand = [...((handoverPark.producedInputs || {}).__by_hand || [])];
    r.runTracker.emit("handover_resumed", { si: r.primary.resumeFrom });
  }
  return GO_ON;
}

module.exports = { resumeHandover };
