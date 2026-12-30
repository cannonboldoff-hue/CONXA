"use strict";
// Before a resume: adopting the parked page for an agent override, handing it to the recorder, and the parks that are no longer wanted.

const { appendRecoveryEvent } = require("../../run");
const { releaseCachedBrowser } = require("../../browser");
// ─── Parked recovery page (Tier 3/4 cross-call self-healing) ──────────────────
// State + page-fingerprint helpers live in recovery_park.js; see that file's
// header for why the failed page is parked instead of torn down.
const { PARK_DIVERGENCE_TOLERANCE, capturePageFingerprint, parkKey } = require("../../recovery/recovery_park");
const _getParkedRecovery    = require("../../recovery/recovery_park").getParked;
const _setParkedRecovery    = require("../../recovery/recovery_park").setParked;
const { _discardPark } = require("../parks");
const { err } = require("../replies");
const { GO_ON, endEarly } = require("./end");

async function adoptPark(r) {
  const { args } = r;
  // Adopt a parked failed page when the agent is resuming THIS skill with an override, so the
  // corrected selector acts on the exact DOM state the recovery request was built from. Parks
  // are keyed per `${workspace_id}:${slug}` (RT-3) — a sibling run's park lives under its own
  // key and is neither read nor discarded here.
  const _resumeOverride = r.effAgentEnabled && r.resolved.length === 1 && r.primary.isResume
    && r.primary.steps[r.primary.resumeFrom] && r.primary.steps[r.primary.resumeFrom]._agent_override;
  r.parkKey = parkKey(r.primary.entry.workspace_id, r.primary.entry.slug);
  r.park = null;
  const _existingPark = _getParkedRecovery(r.parkKey);
  if (_resumeOverride && _existingPark) {
    try {
      _existingPark.page.url();
      // The recovery request described the page as it stood at park time. If it has since
      // navigated or its interactive-element count shifted materially (a timer, websocket
      // push, or unrelated re-render), the agent's corrected selector would be acting on a
      // page it never actually reasoned about — discard rather than silently trust it.
      const currentFp = await capturePageFingerprint(_existingPark.page);
      const parkedFp  = _existingPark.pageFingerprint;
      const diverged = !currentFp || !parkedFp
        || currentFp.url !== parkedFp.url
        || Math.abs(currentFp.interactiveCount - parkedFp.interactiveCount) > PARK_DIVERGENCE_TOLERANCE;
      if (diverged) {
        appendRecoveryEvent({ event: "recovery_park_state_mismatch", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
      } else {
        r.park = _existingPark;
      }
    } catch (_) { r.park = null; }
    if (r.park) { clearTimeout(r.park.timer); _setParkedRecovery(r.parkKey, null); }
  }

  // Build Studio's re-record from a step: the test parked just before step N (`_stop_before_step`). Hand
  // that page to the recorder by letting go of it WITHOUT closing it: the park's timer, listeners, lease
  // and host lock are released and the CDP connection is dropped (a disconnect only), so the panel's
  // views and their sign-in stay open. The panel run id comes back for Studio to give to the recording.
  if (args._handoff_park === true) {
    const handoffPark = r.resolved.length === 1 ? _getParkedRecovery(r.parkKey) : null;
    if (!handoffPark || !handoffPark.hostOwned || !Number.isInteger(handoffPark.guardStepIndex)) {
      await endEarly(r);
      return err(`Nothing is parked in Build Studio's browser for "${r.primary.entry.slug}" (the pause may have expired). Run the replay again.`);
    }
    clearTimeout(handoffPark.timer);
    _setParkedRecovery(r.parkKey, null);
    try {
      handoffPark.context.off("page", handoffPark.attachPageListeners);
      handoffPark.context.off("page", handoffPark.trackOpenedTab);
    } catch (_) { /* best effort */ }
    if (handoffPark.leaseKey) releaseCachedBrowser(handoffPark.leaseKey);
    if (handoffPark.hostRelease) { try { handoffPark.hostRelease(); } catch (_) {} }
    await handoffPark.browser.close().catch(() => {}); // CDP: disconnect only, the views stay
    appendRecoveryEvent({ event: "park_handed_off", slug: r.primary.entry.slug, step_index: handoffPark.guardStepIndex });
    await endEarly(r);
    return {
      content: [{ type: "text", text: `Handed the page before step ${handoffPark.guardStepIndex + 1} over to the recorder. (run_id: ${r.runId})` }],
      _meta: { "conxa/handed_off": { run_id: handoffPark.runId, step_index: handoffPark.guardStepIndex } },
    };
  }

  // EXEC-32: a resume_from that names a step with a pending recovery park, but supplies no
  // step_overrides entry for it, is not resolving anything — the caller (agent) most likely
  // forgot the override. Falling through here would discard the park below and silently run
  // this skill from resumeFrom on a FRESH page: steps before resumeFrom — including navigate —
  // are skipped by design on a resume, so the step would execute against about:blank and report
  // a misleading "Element not found" as if it were a real ground-truth failure. Only refuse when
  // a park actually exists: resume_from with no override is legitimate when there is nothing
  // parked (e.g. resuming after an auth pause on the same still-open page, in sign_in_lost.js) — that must
  // keep working exactly as before.
  if (r.effAgentEnabled && r.resolved.length === 1 && r.primary.isResume && !_resumeOverride
    && _existingPark && Number.isInteger(_existingPark.failedAt) && r.primary.steps[r.primary.resumeFrom]) {
    appendRecoveryEvent({ event: "recovery_resume_missing_override", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
    r.runTracker.emit("wf_fail", { dur: Date.now() - r.wfStartAt, fsi: r.primary.resumeFrom, fc: "recovery_resume_missing_override" });
    await endEarly(r);
    return err(
      `Step ${r.primary.resumeFrom + 1} has a pending recovery request awaiting your pick, but this call ` +
      `supplied resume_from: ${r.primary.resumeFrom} with no step_overrides entry for it. Call execute_skill ` +
      `again for "${r.primary.entry.slug}" with step_overrides: { "${r.primary.resumeFrom}": { "candidate_index": ` +
      `<index> } } (or a selector) to resolve it, or without resume_from to restart the skill from the beginning.`
    );
  }

  // A park still sitting under THIS skill's own key that we did not adopt (state diverged, a
  // non-resume call, or an override that didn't match) is stale for this run — discard it so it
  // can neither leak a browser nor interfere with what's about to run.
  // A pause park (popup decision, agent span, hand-over, guard) that THIS call is resuming at its
  // own step is adopted by its resume block (resume_*.js), not stale: only a recovery park sets
  // `failedAt`, the others carry their own step index.
  const _leftPark = _getParkedRecovery(r.parkKey);
  const _isOwnPausePark = !!_leftPark && r.primary.isResume && r.resolved.length === 1
    && [_leftPark.forkStepIndex, _leftPark.handoverStepIndex, _leftPark.guardStepIndex, _leftPark.spanStepIndex, _leftPark.proofStepIndex]
      .some((n) => Number.isInteger(n) && n === r.primary.resumeFrom);
  if (_leftPark && !_isOwnPausePark) await _discardPark(r.parkKey, _resumeOverride ? "replaced" : "superseded");

  // An agent override with no live, state-matching park to resume on (TTL expired, page
  // crashed, or state diverged) must never silently continue mid-plan on a fresh page — the
  // override was chosen against a DOM state that no longer exists, so applying it to a
  // blank/different page could act on the wrong element. Refuse and ask the agent to restart.
  // This exits before the try/finally in server/execute.js that normally releases this run's slot and flushes
  // the tracker, so both must be torn down by hand here — otherwise this run would sit in
  // runRegistry forever, counting against the concurrency cap with nothing left to release it.
  if (_resumeOverride && !r.park) {
    appendRecoveryEvent({ event: "recovery_resume_refused", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
    r.runTracker.emit("wf_fail", { dur: Date.now() - r.wfStartAt, fsi: r.primary.resumeFrom, fc: "recovery_resume_refused" });
    // Let the fired-but-unawaited receipt flush (wf_start) settle first — _flushNow's own
    // in-flight guard makes a second concurrent flush() call a silent no-op, which would
    // drop this wf_fail event rather than send it.
    await endEarly(r);
    return err(
      `The recovery window for step ${r.primary.resumeFrom + 1} has expired or the page state has changed ` +
      `since the recovery request was issued. Call execute_skill again for "${r.primary.entry.slug}" without ` +
      `resume_from to restart the skill from the beginning.`
    );
  }
  return GO_ON;
}

module.exports = { adoptPark };
