"use strict";
// execute_skill and execute_sequence: one run from admission to its result, park or failure. The stages are in
// execute/; this file holds their order and the one try/catch/finally that lets go of the run.

const { mapErrorToCode } = require("../tracker");
const { appendRecoveryEvent } = require("../run");

// ─── Multi-run registry (RT-3) ─────────────────────────────────────────────────
// Replaces the old single `activeExecution` slot — each concurrent execute_skill/
// execute_sequence call gets its own tracked run, admitted up to CONXA_MAX_CONCURRENT_RUNS.
const runRegistry = require("../runs/run_registry");
const { log } = require("./logger");
const { syncState, getStartupSync } = require("./startup");
const { GO_ON } = require("./execute/end");
const { readRequest, checkGates, admitRun } = require("./execute/admit");
const { loadSkills } = require("./execute/load_skills");
const { startTracking } = require("./execute/tracking");
const { adoptPark } = require("./execute/adopt_park");
const { resumeSpan } = require("./execute/resume_span");
const { resumeFork } = require("./execute/resume_fork");
const { resumeHandover } = require("./execute/resume_handover");
const { resumeGuardOrProof } = require("./execute/resume_guard");
const { openBrowser } = require("./execute/open_browser");
const { attachListeners } = require("./execute/listeners");
const { runSkills } = require("./execute/run_skills");
const { succeed } = require("./execute/result");
const { stopped } = require("./execute/stopped");
const { signInLost } = require("./execute/sign_in_lost");
const { paused } = require("./execute/pauses");
const { failed } = require("./execute/failed");

// ── execute_skill / execute_sequence ─────────────────────────────────────────
async function execute(name, args, extra) {
  const r = { name, args, extra }; // one run: every stage reads and writes it, none keeps a copy of what changes
  let answer = readRequest(r);
  if (answer !== GO_ON) return answer;

  // Hard gate: do not execute against stale data.
  // startupSync always resolves (all failures caught internally) so this never hangs.
  // After the first call the promise is already settled — subsequent calls are instant.
  if (!syncState.complete) {
    await getStartupSync();
  }

  answer = checkGates(r);
  if (answer !== GO_ON) return answer;
  answer = loadSkills(r);
  if (answer !== GO_ON) return answer;
  answer = admitRun(r);
  if (answer !== GO_ON) return answer;
  startTracking(r);

  answer = await adoptPark(r);
  if (answer !== GO_ON) return answer;
  answer = await resumeSpan(r);
  if (answer !== GO_ON) return answer;
  answer = await resumeFork(r);
  if (answer !== GO_ON) return answer;
  answer = await resumeHandover(r);
  if (answer !== GO_ON) return answer;
  answer = await resumeGuardOrProof(r);
  if (answer !== GO_ON) return answer;

  // PROD-18: every surviving path (fresh run or an adopted park) crosses here exactly
  // once, and none of the early returns above reach this line — so this is the one place
  // to settle the start receipt before any browser work begins.
  // Values this run made before it paused (an extract's output) are not in the caller's arguments,
  // so a resume would lose them for later steps and for the final outputs.
  if (r.park && r.park.producedInputs) {
    for (const [k, v] of Object.entries(r.park.producedInputs)) {
      if (r.primary.inputs[k] === undefined) r.primary.inputs[k] = v;
    }
  }
  await r.receiptFlush;

  r.page = null;
  // True when _browser/_context are a view borrowed from Conxa Execute's own panel
  // (see host_browser.js) rather than a Chromium this process launched — every
  // teardown site must check this before closing anything (see teardownExecBrowser).
  r.hostOwned = false;
  // EXEC-41 Stage 2: the run id a host-owned browser was actually registered under with
  // Execute's panel (see browser_panel.js's `_runs` map, keyed by whatever runId `new_view`
  // was called with). Defaults to this call's OWN _runId — correct for a fresh run, where
  // they're the same value. A RESUMED park is the one case they diverge: _runId above is
  // freshly generated for every execute_skill call (including a resume), but the browser
  // view Execute is holding was registered under the run's ORIGINAL id — restored from
  // _park.runId below. Every teardownExecBrowser/_setParkedRecovery/runPlan call in this
  // function must use _hostRunId, never _runId, when talking to Execute or the tab registry,
  // or a resumed run's teardown/tab_open would target a runId Execute has never heard of.
  r.hostRunId = r.runId;
  // Cache-lease key for _context, when it came from browser.js's headless cache (null for a
  // watch:true run, or a run that got its own uncached browser because the cache slot was
  // already leased by a concurrent run — see getCachedBrowser). Released at every teardown
  // path below except a park, which holds the lease until it's resumed or discarded (RT-3).
  r.leaseKey = null;
  // Host-lock release (RT-3 follow-up — host_lock.js). Held for the whole run, including
  // through a park, exactly like _leaseKey above: a parked page is a live, uncommitted
  // interaction with the target platform, and letting a sibling run mutate the same platform
  // while this one's fix is pending would be exactly the race this exists to prevent.
  r.hostRelease = null;
  // EXEC-14: track every tab opened during this run (populated once `_context` is known,
  // below) so closeExtraTabs (tabs.js) can close it alongside `page` on every exit path —
  // success, cancelled, session-expired, and non-parkable failure all need this, not just
  // success, so it's declared here rather than inside the try block, where the catch block
  // below couldn't see it.
  r.openedTabs = new Set();
  // Same reason as _openedTabs above: catch{} is a SIBLING block to try{}, not a nested one,
  // so a const/let declared inside try{} does not exist at all inside catch{} — referencing it
  // there throws "is not defined" (not a TDZ error) on every failure path, not just some.
  // These three are assigned inside the try block below (once _context/runtimeLog/etc. are
  // available) but must be declared out here so every cleanup call site in catch{} — cancelled,
  // session-expired, and the generic non-parkable-failure branch — can actually see them.
  r.attachPageListeners = null;
  r.trackOpenedTab = null;
  // Same reason: the popup-pause branch in catch{} hands the open OK/Cancel box over with the park.
  r.dialogQueue = [];
  try {
    answer = await openBrowser(r);
    if (answer !== GO_ON) return answer;
    attachListeners(r);
    await runSkills(r);
    return await succeed(r);
  } catch (runErr) {
    r.phase(`steps_failed:${mapErrorToCode(runErr)}`);
    // A parked wait is not a failure: a step still working, or a run handed to an agent that asked to go on
    // (a "someone says yes first" step). Logged as a pause, never as an error.
    const parkedWait = !!(runErr.proofPause || runErr.spanPause || runErr.forkPause || runErr.guardPause);
    if (runErr.spanPause) {
      log("info", "execute_paused", { run_id: r.runId, skill: r.primary.entry.slug, reason: "agent_span" });
    } else if (!parkedWait) {
      log("error", "execute_failed", { run_id: r.runId, skill: r.primary.entry.slug, error: runErr.message });
      appendRecoveryEvent({ event: "terminal_failure", run_id: r.runId, slug: r.primary.entry.slug, error: runErr.message });
    }
    if (!parkedWait) r.runTracker.emit("wf_fail", {
      dur: Date.now() - r.wfStartAt,
      fsi: runErr.failedAt ?? null,
      fc:  runErr.couldntConfirm ? "couldnt_confirm" : mapErrorToCode(runErr),
      ...(runErr.couldntConfirm ? { oc: "couldnt_confirm" } : {}),
      ...(r.trigger === "scheduled" ? { trig: "sched" } : {}),
    });
    // Do NOT flush/destroy the tracker here — the Tier 3/4 recovery-request and
    // park-created events (in execute/pauses.js and execute/failed.js, and inside _buildFailureResponse) haven't been emitted
    // yet. Tearing the tracker down this early silently drops that telemetry. The tracker
    // is flushed once, in `finally`, after every code path in this catch block has had a
    // chance to emit.

    answer = await stopped(r, runErr);
    if (answer !== GO_ON) return answer;
    answer = await signInLost(r, runErr);
    if (answer !== GO_ON) return answer;
    answer = await paused(r, runErr);
    if (answer !== GO_ON) return answer;
    return await failed(r, runErr);
  } finally {
    if (r.abortSignal) r.abortSignal.removeEventListener("abort", r.onAbort);
    runRegistry.end(r.runId);
    // Single flush point for every exit path (success, deadline, cancel, and the
    // Tier 3/4 recovery-request/park-created path) — guarantees every event emitted
    // above (wf_ok, wf_fail, tier_escalated, park_created, park_resumed, override_applied)
    // is actually sent before the tracker's timer is torn down.
    await r.tracker.flush();
    r.phase("tracking_flushed");
    r.tracker.destroy();
  }
}

module.exports = { execute };
