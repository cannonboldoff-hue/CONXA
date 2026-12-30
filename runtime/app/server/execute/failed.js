"use strict";
// A step that failed: build the answer, then park the page for an agent's fix or close everything down.

const { plainCause } = require("../../errors");
const { appendRecoveryEvent, stepAssertions, frameScopedInventory } = require("../../run");
const { closeExtraTabs } = require("../../page/tabs");
const proofMod = require("../../proof/proof");
const { CONXA_DATA_DIR, SKILL_PACKS_DIR, _effectiveRecoveryTier, PARK_TTL_MS } = require("../settings");
const { log } = require("../logger");
const { _discardPark } = require("../parks");
const { err } = require("../replies");
const { closeDown, parkPage } = require("./end");

// ─── Build failure response ───────────────────────────────────────────────────
// Payload assembly lives in failure_response.js (extracted verbatim so the
// Tier 3/4 prompt text is unit-testable without loading this server). This
// wrapper binds the module state (appendRecoveryEvent,
// stepAssertions, frameScopedInventory come from run.js)
// at call time. `exec` is the calling run's own registry entry (RT-3) — never
// a shared/global execution slot — so its sentVisualRefs set is scoped to
// this run alone.
async function _buildFailureResponse(page, errObj, resolvedEntry, runTracker, steps = null, exec = null, inputs = null) {
  const { maxRecoveryTier, agentRecoveryEnabled } = _effectiveRecoveryTier(resolvedEntry && resolvedEntry.manifest);
  return require("../../recovery/failure_response").buildFailureResponse(
    page, errObj, resolvedEntry, runTracker, steps,
    {
      agentRecoveryEnabled,
      maxRecoveryTier,
      sentVisualRefs: exec && exec.sentVisualRefs,
      appendRecoveryEvent,
      stepAssertions,
      frameScopedInventory,
      // Lets _resolveVisualRef reach the synced content-addressed artifact store for the
      // recording-time reference image (see failure_response.js) — without this the
      // step's `visual_ref` can never resolve and the armed round loses its ground-truth image.
      skillPacksDir: SKILL_PACKS_DIR,
      // BUILD-26 stage (a1): lets the Studio-ceiling branch file failure evidence under this
      // run's own workspace — `exec` already carries both, no new plumbing.
      dataDir: CONXA_DATA_DIR,
      runId: exec && exec.runId,
      runStartTs: exec && exec.startedAt,
      // The run's inputs, so the failure evidence can say which ones the failing step read.
      inputs,
    }
  );
}

async function failed(r, runErr) {
  // Multi-tab: use the tab the failing step actually ran on, not always the initial tab —
  // the recovery request (and its DOM fingerprint) must describe the page that failed.
  const _failedPage = runErr.failedPage || r.page;

  // Wrapped: if assembling the recovery payload itself throws (screenshot/digest/fs error),
  // the platform lock and browser lease must still be released below rather than leaking —
  // this is best-effort evidence-building, not something that should turn into a stuck lock.
  const failResp = _failedPage
    ? await (async () => {
        try {
          return await _buildFailureResponse(_failedPage, runErr, runErr.fromEntry || r.primary.entry, r.runTracker, r.resolved.length === 1 ? r.primary.steps : null, r.exec, r.primary.inputs);
        } catch (buildErr) {
          log("error", "failure_response_build_failed", { run_id: r.runId, error: buildErr && buildErr.message });
          const { summary, detail } = plainCause(runErr);
          return err(`Execution failed: ${summary} (${detail}) — the detailed recovery report could not be built (${plainCause(buildErr).summary}).`);
        }
      })()
    : (() => {
        // No page to build the full recovery response against (e.g. browser launch or
        // platform-lock failure before a page ever opened) — shape it the same way stepFailure
        // does rather than surfacing the raw internal error.
        const { summary, detail } = plainCause(runErr);
        return err(`Execution failed: ${summary} (${detail})`);
      })();
  if (failResp && Array.isArray(failResp.content) && runErr.couldntConfirm) {
    // The step ran but nothing confirmed it finished, and it can't safely be repeated: say so in the
    // first words (Proof of Done), not as an ordinary failure. Still an error result: a caller that
    // only checks success must not read it as one.
    failResp.content.unshift({ type: "text", text: `${proofMod.leadWord("couldnt_confirm")} ${runErr.rawMessage || runErr.message}` });
    failResp.structuredContent = {
      outcome: "couldnt_confirm",
      steps: [...r.proofSteps, ...((runErr.proof && runErr.proof.steps) || [])].slice(0, 200),
    };
  }
  // A repeated step that stopped (or was already half done): say what happened to each item. Stopped with earlier
  // items proven is "Partly done.", still an error result.
  const _failItems = [...r.proofItems, ...(runErr.items || [])];
  if (failResp && Array.isArray(failResp.content) && _failItems.length) {
    const partly = r.partly || runErr.partlyDone === true;
    failResp.content.unshift({ type: "text", text: `${partly ? `${proofMod.leadWord("partly_done")} ` : ""}${proofMod.itemsText(_failItems)}` });
    failResp.structuredContent = {
      ...(failResp.structuredContent || { steps: r.proofSteps.slice(0, 200) }),
      ...(partly ? { outcome: "partly_done" } : {}),
      items: _failItems.slice(0, 20),
    };
  }
  if (failResp && runErr.fault && runErr.faultKind === "page_size") {
    // The test browser was not showing the page at its normal size (a minimized window): the run could not be
    // trusted, which says nothing about the workflow. Studio reads this and leaves the last test result alone.
    failResp._meta = { ...(failResp._meta || {}), "conxa/couldnt_run": { kind: "page_size", run_id: r.runId, step_index: runErr.failedAt } };
  }
  if (failResp && runErr.handoverTimedOut) {
    // Nobody finished the hand-over in the time given and it can't be parked: the run could not be judged,
    // which says nothing about the workflow. Studio reads this and leaves the last test result alone.
    failResp._meta = { ...(failResp._meta || {}), "conxa/couldnt_run": { kind: "handover_timeout", run_id: r.runId, step_index: runErr.failedAt } };
  }
  // What kind of failure it was, as a code the app can act on (a list stops at once on a website outage).
  if (failResp) {
    failResp._meta = { ...(failResp._meta || {}),
      "conxa/failure": { kind: require("../../recovery/failure_response").failureKind(runErr), step_index: runErr.failedAt, run_id: r.runId } };
  }
  if (failResp && Array.isArray(failResp.content)) {
    // EXEC-36/BUILD-28(a) — same warnings a passing run would have surfaced, so a run that
    // failed BECAUSE of a drift/environment mismatch says so instead of reading like an
    // ordinary selector/timing failure. _allWarnings covers earlier skills in a sequence;
    // runErr.warnings (set by stepFailure) covers this skill's own run up to the failure.
    const _runWarnings = r.allWarnings.slice();
    if (Array.isArray(runErr.warnings)) {
      for (const w of runErr.warnings) if (!_runWarnings.includes(w)) _runWarnings.push(w);
    }
    if (_runWarnings.length) {
      failResp.content.push({ type: "text", text: `Warning:\n${_runWarnings.map(w => `  ${w}`).join("\n")}` });
    }
    // PROD-3-DRYRUN layer 5 — a destructive step may already have landed
    // (actionMayHaveTakenEffect, EXEC-24's signal) before this run died. OFFER the linked
    // compensation skill as a next step; never run it automatically — an unattended
    // compensating write after an unknown failure is a second uncontrolled action.
    const _compEntry = runErr.fromEntry || r.primary.entry;
    const _compSlug = runErr.actionMayHaveTakenEffect && _compEntry && _compEntry.manifest
      ? String(_compEntry.manifest.compensation_skill || "").trim() : "";
    if (_compSlug) {
      failResp.content.push({ type: "text", text:
        `This may have already taken effect before the failure. A cleanup workflow is available: ` +
        `call execute_skill with skill: "${_compSlug}" to undo it.` });
    }
    failResp.content.push({ type: "text", text: `(run_id: ${r.runId})` });
  }

  // Park the live failed page for an agent-mediated (Tier 3/4) resume instead of tearing it
  // down — so the corrected selector lands on the same DOM the recovery request describes.
  // Only for single-run selector/verify failures with agent recovery enabled; auth/cancel
  // and Studio-ceiling failures are terminal and clean up normally.
  // PROD-3: a destructive-halt or entity-binding-miss failure is a deliberate fail-closed
  // stop, not exhausted recovery — never park it for an agent-mediated resume, which is what
  // would let a step_overrides candidate pick a different (possibly wrong) element or row.
  const parkable = _failedPage && r.effAgentEnabled && r.resolved.length === 1
    && typeof runErr.failedAt === "number" && !runErr.session_expired && !runErr.cancelled
    && !runErr.destructiveHalt && !runErr.entityNotFound && !runErr.partlyDone
    && !runErr.forkDecisionNeeded && !runErr.badInput && !runErr.elementDoubt && !runErr.fault && !runErr.agentSpanRefused && !runErr.handoverFailed;
  if (parkable) {
    // The lease (if any — see _leaseKey in server/execute.js), the host lock (see _hostRelease in server/execute.js), and
    // this call's own page-listener closures are handed to the park, not released/detached
    // here: the park keeps the browser leased and the target platform locked (RT-3 — a
    // headless park must survive its full TTL, not the idle-cache's 90s; and a sibling run
    // must stay blocked from touching the same platform while this fix is pending) until
    // whichever call resumes or discards this park releases them.
    await parkPage(r, _failedPage, { ttlMs: PARK_TTL_MS, pauseRunId: false, onExpire: () => { _discardPark(r.parkKey, "ttl"); } },
      { failedAt: runErr.failedAt });
    // Only the parked page survives — any other tab this run opened (the failure wasn't
    // necessarily on the newest tab) is closed now rather than left to leak.
    await closeExtraTabs(r.openedTabs, _failedPage);
    appendRecoveryEvent({ event: "recovery_park_created", slug: r.primary.entry.slug, step_index: runErr.failedAt, ttl_ms: PARK_TTL_MS });
    log("info", "recovery_park_created", { run_id: r.runId, skill: r.primary.entry.slug, step_index: runErr.failedAt });
    r.runTracker.emit("park_created", { si: runErr.failedAt });
  } else {
    await closeDown(r, { failedPage: _failedPage });
  }
  return failResp;
}

module.exports = { failed };
