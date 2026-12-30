"use strict";
// Letting a run in: reading the request, the gates before the skills are loaded, and its place among the running ones.

const { checkRetryBudget } = require("../../run");
const { parkKey } = require("../../recovery/recovery_park");
const runRegistry = require("../../runs/run_registry");
const { _effectiveRecoveryTier, EXECUTION_DEADLINE_MS } = require("../settings");
const { log } = require("../logger");
const { getUpdateGate } = require("../startup");
const { _stepsRun } = require("../parks");
const { getServer } = require("../reenter");
const { err } = require("../replies");
const { _newRunId } = require("../sign_in_wait");
const { GO_ON } = require("./end");

// ─── Concurrency cap message (RT-3) ────────────────────────────────────────────
// Shared by the fast pre-resolve refusal and the atomic admission check at exec-creation —
// same wording either way, and it deliberately never suggests calling cancel_execution: a
// caller past the cap didn't start the runs in the way, and cancelling a sibling's run to make
// room for its own is exactly the wrong move.
function _tooManyRunsMessage() {
  const active = runRegistry.list();
  const named = active.map((r) => `${r.skill} (run_id: ${r.run_id})`).join(", ");
  return `Too many workflows are already running (${active.length}/${runRegistry.MAX_CONCURRENT_RUNS}): ` +
    `${named}. Call get_execution_status to check progress, or wait for one to finish before starting another.`;
}

function readRequest(r) {
  const { name, args } = r;
  r.watch = args.watch !== false;
  // PROD-5: distinguish scheduled runs from chat-driven ones in logs/telemetry.
  // Only the scheduler daemon sends _trigger; anything else is chat-driven.
  // The app says "manual" (a button) or "list" (one row of a list); it only changes what the report calls it.
  r.trigger = ["scheduled", "manual", "list"].includes(args._trigger) ? args._trigger : "chat";
  r.runs = name === "execute_sequence"
    ? (Array.isArray(args.skills) ? args.skills : [])
    : [{ skill: args.skill, workspace_id: args.workspace_id, inputs: args.inputs, resume_from: args.resume_from, step_overrides: args.step_overrides, review_results: args.review_results, span_actions: args.span_actions, dry_run: args.dry_run, _steps_sha: args._steps_sha }];

  if (r.runs.length === 0) return err("No skills provided.");
  return GO_ON;
}

// The gates before any skill is loaded.
function checkGates(r) {
  // A newer host exe is staged but this process is still the old one — refuse new runs so
  // the user restarts and actually gets it, identically in every MCP client (Execute turns
  // this same condition into its one-click dialog). Scheduled runs are exempt: their daemon
  // spawns its own exe, so a chat-host restart wouldn't help and nobody is present to act.
  if (getUpdateGate().gated) {
    if (r.trigger === "scheduled") {
      log("info", "update_gate_skipped_scheduled", { staged: getUpdateGate().staged });
    } else {
      let host = "this app";
      try { host = getServer().getClientVersion()?.name || host; } catch (_) {}
      return err(
        `Conxa has been updated to ${getUpdateGate().staged}. Quit and reopen ${host} to finish — ` +
        `skills will run again as soon as it restarts.`
      );
    }
  }

  // Concurrency cap (RT-3): several runs may be genuinely active at once (separate chats, or
  // one chat firing several tool calls). Refuse honestly past the cap instead of pretending
  // only one run can ever exist — and never tell the caller to cancel a run it doesn't own.
  if (runRegistry.count() >= runRegistry.MAX_CONCURRENT_RUNS) return err(_tooManyRunsMessage());
  return GO_ON;
}

function admitRun(r) {
  const { args } = r;
  // RT-9: Studio-only test guard — pause (parked) before the first step the compiler marked
  // `destructive`, resume with `_guard_release`. Read from the top-level args (never from a
  // per-run entry): customer and agent callers never set these, so for them both stay false.
  r.guardPause = args._pause_before_irreversible === true;
  r.guardRelease = args._guard_release === true;
  r.guardSkip = Array.isArray(args._guard_skip) ? args._guard_skip.filter((k) => typeof k === "string") : [];
  // Build Studio only: park BEFORE this step of the primary skill (segment re-recording). Never set by a
  // customer or an agent, so for them it stays undefined and nothing changes.
  r.stopBefore = Number.isInteger(args._stop_before_step) && args._stop_before_step >= 0 ? args._stop_before_step : undefined;

  // EXEC-21: a handover step needs a person to actually see and click something — there is no
  // window for that in a headless run. Force one open rather than deadlocking on a banner
  // nobody can see; watch was already resolved above, before we could know what's in the pack.
  if (!r.watch && r.resolved.some((r) => Array.isArray(r.steps) && r.steps.some((s) => s && (s.type === "handover" || s.on_missing === "ask")))) {
    r.watch = true;
    log("info", "handover_forced_watch", { skills: r.resolved.map((r) => r.entry.slug) });
  }

  // Retry budget check on resume
  r.primary = r.resolved[0];
  // PROD-3 "Strict Mode": every agent-mediated recovery decision below (override/resume/park)
  // is gated on the PRIMARY skill's own effective ceiling — the only skill park/resume ever
  // applies to (both are already gated on resolved.length === 1 in adopt_park.js and failed.js).
  ({ maxRecoveryTier: r.effMaxTier, agentRecoveryEnabled: r.effAgentEnabled } =
    _effectiveRecoveryTier(r.primary.entry.manifest));

  if (r.primary.isResume && !checkRetryBudget(r.primary.entry.slug, r.primary.resumeFrom))
    return err(`Retry budget exhausted at step ${r.primary.resumeFrom}. Fix the root cause in execution.json before retrying from step 0.`);

  // Acquire a run slot (RT-3: one of possibly several concurrent runs, not a single process-wide
  // lock). runId is generated here — earlier than before — because the registry keys runs by it.
  // `_run_id` (internal, like `_trigger`): set by _handleTool for every run, so the id it records
  // the outcome under is this one; a run that waited for sign-in in the background resumes under
  // the id its caller was already given, so get_execution_status keeps answering for it.
  r.runId = args._run_id ? String(args._run_id) : _newRunId();
  // Diagnostic phase markers (test_phase log entries) — pinpoint where a slow "Run Test" click
  // actually spends its time: host-lock wait, the two sequential Chromium launches inside
  // getCachedBrowser (headless session-validate + visible exec context), and the settle/drift
  // gate before step 0 fires. Read by conxa_compile/packaging/runtime_tool.py, which relays each one to
  // Build Studio's test log in real time. Cheap (a handful of log() calls); remove only if this
  // stops being useful, not because it "looks unused" — its consumer is a text-matching regex,
  // not a caller in this file.
  const _t0 = Date.now();
  r.phase = (phase, extra) => log("info", "test_phase", { run_id: r.runId, phase, ms: Date.now() - _t0, ...(extra || {}) });
  r.exec = {
    runId:           r.runId,
    slug:            r.primary.entry.slug,
    workspace_id:    r.primary.entry.workspace_id,
    step:            0,
    total:           r.resolved.reduce((n, r) => n + r.steps.length, 0),
    startedAt:       new Date().toISOString(),
    cancelRequested: false,
    deadlineAt:      Date.now() + EXECUTION_DEADLINE_MS,
    deadlineExceeded: false,
    sentVisualRefs:  new Set(), // P5: tracks which (slug:stepIndex) visual refs were sent this execution
    waitingForHost:  null, // set while blocked in host_lock.js; see run_registry.list()
    trigger: r.trigger, // "scheduled" (PROD-5 daemon) | "chat" — surfaced in execute_start in tracking.js
  };
  // No `await` since the pre-resolve cap check above, so this can only fail here if that check
  // ever stops being the sole gate — kept as the authoritative admission rather than trusting
  // the earlier advisory check alone.
  if (!runRegistry.begin(r.exec)) return err(_tooManyRunsMessage());
  // Only once the run is let in: a refused call leaves an older paused run waiting, with the steps it was given.
  if (!r.primary.isResume) _stepsRun.set(parkKey(r.primary.entry.workspace_id, r.primary.entry.slug), r.primary.stepsSha);
  return GO_ON;
}

module.exports = { readRequest, checkGates, admitRun };
