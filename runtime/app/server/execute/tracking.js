"use strict";
// What a run has from its start: deadline and cancel check, abort signal, start log, tracker, collected results, receipt flush.

const { appendRecoveryEvent } = require("../../run");
const { createTracker } = require("../../tracker");
const runRegistry = require("../../runs/run_registry");
const { RUNTIME_VERSION, INSTALL_ID, EXECUTION_DEADLINE_MS } = require("../settings");
const { log } = require("../logger");

function _trackingStatus(pack) {
  const tracking = (pack && pack.tracking) || {};
  return {
    enabled: tracking.enabled === true,
    tracking_url_present: Boolean(tracking.tracking_url),
    tracking_token_present: Boolean(tracking.tracking_token),
    company_id: tracking.company_id || "",
    workspace_id: pack?.published?.workspace_id || pack?.workspace_id || "",
    sync_endpoint: pack?.sync_endpoint || "",
  };
}

function startTracking(r) {
  const { name, extra } = r;
  // Wall-clock watchdog: trips the same cancel path as a client abort once the execution budget
  // is spent, so the run stops and returns *before* the client's request timeout fires (turning a
  // silent 4-minute hang into a fast, actionable failure). Checked at every step / recovery-stage
  // boundary; all Playwright ops are individually bounded, so it is observed within seconds of
  // expiring. Distinguished from a client cancel by the deadlineExceeded flag (see stopped.js).
  r.execCancelled = () => {
    if (r.exec.cancelRequested) return true;
    if (Date.now() >= r.exec.deadlineAt) {
      if (!r.exec.deadlineExceeded) {
        r.exec.deadlineExceeded = true;
        log("warn", "execution_deadline_exceeded",
          { run_id: r.runId, skill: r.primary.entry.slug, step: r.exec.step, deadline_ms: EXECUTION_DEADLINE_MS });
        appendRecoveryEvent({ event: "execution_deadline_exceeded", run_id: r.runId, slug: r.primary.entry.slug, step: r.exec.step });
      }
      return true;
    }
    return false;
  };

  // Honour MCP protocol cancellation. The SDK aborts `extra.signal` when the client sends
  // notifications/cancelled — which a client also does when its own request times out. Without
  // this, the runtime kept executing after the client gave up, parked a browser the client can
  // never resume, and produced a response the SDK silently drops. `runPlan`'s cancelCheck reads
  // exec.cancelRequested, so flipping it here makes both the step loop and the recovery cascade
  // yield promptly and tear down cleanly. (cancel_execution sets the same flag on this same run.)
  r.abortSignal = extra && extra.signal;
  r.onAbort = () => {
    r.exec.cancelRequested = true;
    log("info", "execution_cancelled_by_client", { run_id: r.runId, skill: r.primary.entry.slug });
    appendRecoveryEvent({ event: "execution_cancelled_by_client", run_id: r.runId, slug: r.primary.entry.slug });
  };
  if (r.abortSignal) {
    if (r.abortSignal.aborted) r.onAbort();
    else r.abortSignal.addEventListener("abort", r.onAbort, { once: true });
  }

  log("info", "execute_start", {
    run_id: r.runId,
    tool: name,
    run_count: r.resolved.length,
    skill: r.primary.entry.slug,
    workspace_id: r.primary.entry.workspace_id,
    total_steps: r.resolved.reduce((n, r) => n + r.steps.length, 0),
    watch: r.watch,
    trigger: r.exec.trigger,
    max_recovery_tier: r.effMaxTier,
    concurrent_runs: runRegistry.count(),
    tracking: _trackingStatus(r.primary.entry.pack),
  });

  // Set up lightweight tracker for this execution
  r.tracker    = createTracker(r.primary.entry.pack?.tracking || {}, {
    runtime_version: RUNTIME_VERSION,
    workflow_id:      r.primary.entry.slug,
    // the published version the admin sees in Fleet; the manifest keeps its draft default (0.1.0) after publishing
    // The version sync installed (version.json) is the one the cloud knows the step names for; the others default to 0.1.0.
    workflow_version: require("../../packs/installed_versions").installedSkillVersions({ run: r.primary.entry })[r.primary.entry.workspace_id]?.[r.primary.entry.slug]
      || r.primary.entry.pack?.skill_pack_version || r.primary.entry.manifest?.version || "0",
    company_id:      r.primary.entry.workspace_id,
    log,
  });
  // _runId was generated earlier, at admission (runRegistry.begin), not here — see admit.js.
  r.runTracker = r.tracker.forRun(r.runId, { uid: INSTALL_ID, wid: "" });
  r.wfStartAt  = Date.now();
  r.totalRecovered = 0;
  // EXEC-36/BUILD-28(a): drift/environment-mismatch warnings collected across every skill in
  // this run (execute_sequence can chain several), surfaced on both the success and failure
  // paths (result.js, failed.js) — deduped so a warning that would repeat identically per-skill (a shared
  // pack-level environment mismatch) only appears once.
  r.allWarnings = [];
  // Values this run read off the page (extract steps), and steps its inputs switched off (run_if).
  r.outputs = {};
  r.skippedByInput = [];
  // PROD-3-DRYRUN: every destructive step skipped (resolved but never acted on) across every
  // skill in this run, so a dry-run's response can name exactly what it withheld.
  r.dryRunSkipped = [];
  // Proof of Done: what each step proved, and plain notes for steps that finished without the proof they
  // needed (see proof.js / run/prove.js::proveStep). Across every skill in this run.
  r.proofSteps = [];
  r.proofNotes = [];
  r.proofItems = []; // repeated steps that ended with some items proven and some not (proof.itemsText)
  r.partly = false;
  r.nothingProven = false;
  if (r.overrideAppliedCount) r.runTracker.emit("override_applied", { n: r.overrideAppliedCount });

  // Signal agent-mediated recovery retry (Tier 3/4) when resuming mid-plan.
  if (r.primary.isResume) {
    const hasOverride = r.effAgentEnabled && r.primary.steps[r.primary.resumeFrom] && r.primary.steps[r.primary.resumeFrom]._agent_override;
    r.runTracker.emit("rec_start", { si: r.primary.resumeFrom, l: hasOverride ? 3 : 5, sc: hasOverride ? "agent_override" : "llm_intent" });
  }
  r.runTracker.emit("wf_start", { trig: r.trigger });
  // PROD-18 evidence receipt: fire the flush now so the start batch is off the wing and
  // in flight before any browser work, but don't await it here — the four early-return
  // refusal paths in the resume_*.js and adopt_park.js files (recovery/review resume refused) already hand-flush the tracker
  // on their own way out, so blocking this line would double the wait on those paths.
  // Awaited (bounded 2s, not the 5s default) right before browser work begins, at the
  // `let page = null;` seam in server/execute.js, which every surviving path crosses exactly once.
  r.receiptFlush = r.tracker.flush({ timeoutMs: 2000 });
}

module.exports = { startTracking };
