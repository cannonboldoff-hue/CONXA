"use strict";
// execute_skill and execute_sequence: one run from admission to its result, park or failure. Moved whole.

const path = require("path");
const fs = require("fs");
const { createHash } = require("crypto");
const hostBridge = require("../host_bridge");
const semver = require("../host_bridge").hostRequire("semver");
const { fingerprintName } = require("../accessible_name");
const planGate = require("../plan_gate");
const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page_eval");
const loginSignals = require("../login_signals");
const pageStatus = require("../page_status");
const { plainCause } = require("../errors");
const hostBrowser = require("../host_browser");
const { inputsFailingPattern } = require("../interpolate");
const { DOWNLOAD_WAIT_TIMEOUT_MS } = require("../run_config");
const { capture } = require("../page_geometry");
const skillLoader = require("../skill_loader");
const sync = require("../sync");
const authManager = require("../auth_manager");
const { runPlan, enrichStepsWithRecovery, applyStepOverrides, appendRecoveryEvent, clearRetryBudget, checkRetryBudget, isAuthFailure, addressHoldsTheStep, stepAssertions, frameScopedInventory, uniqueDownloadName, sweepOldRuns, extractZipOnce, declaredOutputNames, dismissNativeQuestions } = require("../run");
const { getCachedBrowser, releaseCachedBrowser, teardownExecBrowser, captureReAuth, saveReAuthState, awaitAuthPending, describeAuthWait, _resolveGroup: resolveGroup } = require("../browser");
const { resolveTargetHosts } = require("../target_hosts");
const callWorkflow = require("../call_workflow");
const { createTracker, mapErrorToCode } = require("../tracker");
const { closeExtraTabs, pageListeners } = require("../tabs");
const policyGate = require("../policy_gate");
const { CONXA_DATA_DIR, SKILL_PACKS_DIR, CACHE_DIR, SESSIONS_DIR, RUNTIME_VERSION, IS_LOCAL_DEV_RUNTIME, INSTALL_ID, APP_CAPABILITIES, _effectiveRecoveryTier, EXECUTION_DEADLINE_MS, SIGN_IN_HERE_MAX_WAIT_MS, PARK_TTL_MS, PROOF_PARK_TTL_MS, CONXA_API } = require("./settings");
const { log, _redact } = require("./logger");
const { getSkillIndex, setSkillIndex, _resolveSkill, _readDeclaredInputs, _producedInputs, _loadSkillSteps, _withCallees } = require("./skill_index");
const { syncState, getUpdateGate, getStartupSync } = require("./startup");
const { _unansweredNativeBoxes, _stepsRun, _opensAt, _discardPark } = require("./parks");
const { _handleTool, getServer } = require("./reenter");
const { err } = require("./replies");
const { _awaitingAuthMessage, _visitedApps, _appRefs, _newRunId, _detachUntilSignedIn } = require("./sign_in_wait");

// ─── Parked recovery page (Tier 3/4 cross-call self-healing) ──────────────────
// State + page-fingerprint helpers live in recovery_park.js; see that file's
// header for why the failed page is parked instead of torn down.
const { PARK_DIVERGENCE_TOLERANCE, capturePageFingerprint, parkKey } = require("../recovery_park");
const _getParkedRecovery    = require("../recovery_park").getParked;
const _setParkedRecovery    = require("../recovery_park").setParked;
// Per-skill round state for agent-mediated recovery (round count + the stagnation
// cap) plus the candidate_index nomination maps published by each digest. Every
// round is armed; there is no tier escalation. See recovery_stage.js.
const recoveryStage = require("../recovery_stage");
const agentSpanMod = require("../agent_span"); // Engine v2 C4: the agent_span step (rounds are driven below)

// ─── Multi-run registry (RT-3) ─────────────────────────────────────────────────
// Replaces the old single `activeExecution` slot — each concurrent execute_skill/
// execute_sequence call gets its own tracked run, admitted up to CONXA_MAX_CONCURRENT_RUNS.
const runRegistry = require("../run_registry");
// Per-external-host mutual exclusion (RT-3 follow-up) — two runs touching the SAME external
// platform serialize against each other; runs on different platforms stay fully parallel.
const hostLock = require("../host_lock");
const runSlot = require("../run_slot");

// Outcome-fork pause/resume: a popup decision only a person can make. A planned pause, never
// recovery -- and a human (not a model) answers it; see fork_pause.js's header.
const pickMemory = require("../pick_memory");
const popupMemory = require("../popup_memory");
const stepSkipMemory = require("../step_skip_memory");
const learnedSteps = require("../learned_steps");
const _versionOf = (entry) => String(((entry && entry.manifest) || {}).version || ""); // answers kept for one version are never used in another
const { validateForkAnswer, buildForkRequest, checkReviewRetry, clearReviewRetry, REVIEW_RETRY_MAX } = require("../fork_pause");
const appKnowledgeFile = require("../app_knowledge");
const proofMod = require("../proof");

// EXEC-21 (hand-over shape): the human sibling of the agent span, same reasoning for staying
// its own module — a hand-over is a planned pause, not a failure, and must never touch
// recovery_stage.js's escalation state or retry_budget.js's map. See handover.js's header for
// why its park differs from the span's (host lock released, no fixed TTL, no closeExtraTabs).
const handoverMod = require("../handover");
const HANDOVER_PARK_TTL_MS = handoverMod.HANDOVER_PARK_TTL_MS;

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

// ─── Build failure response ───────────────────────────────────────────────────
// Payload assembly lives in failure_response.js (extracted verbatim so the
// Tier 3/4 prompt text is unit-testable without loading this server). This
// wrapper binds the late-assigned module state (appendRecoveryEvent,
// stepAssertions, frameScopedInventory are set inside the SDK try block above)
// at call time. `exec` is the calling run's own registry entry (RT-3) — never
// a shared/global execution slot — so its sentVisualRefs set is scoped to
// this run alone.
async function _buildFailureResponse(page, errObj, resolvedEntry, runTracker, steps = null, exec = null, inputs = null) {
  const { maxRecoveryTier, agentRecoveryEnabled } = _effectiveRecoveryTier(resolvedEntry && resolvedEntry.manifest);
  return require("../failure_response").buildFailureResponse(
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

// ── execute_skill / execute_sequence ─────────────────────────────────────────
async function execute(name, args, extra) {
    let watch = args.watch !== false;
    // PROD-5: distinguish scheduled runs from chat-driven ones in logs/telemetry.
    // Only the scheduler daemon sends _trigger; anything else is chat-driven.
    // The app says "manual" (a button) or "list" (one row of a list); it only changes what the report calls it.
    const trigger = ["scheduled", "manual", "list"].includes(args._trigger) ? args._trigger : "chat";
    const runs = name === "execute_sequence"
      ? (Array.isArray(args.skills) ? args.skills : [])
      : [{ skill: args.skill, workspace_id: args.workspace_id, inputs: args.inputs, resume_from: args.resume_from, step_overrides: args.step_overrides, review_results: args.review_results, span_actions: args.span_actions, dry_run: args.dry_run, _steps_sha: args._steps_sha }];

    if (runs.length === 0) return err("No skills provided.");

    // Hard gate: do not execute against stale data.
    // startupSync always resolves (all failures caught internally) so this never hangs.
    // After the first call the promise is already settled — subsequent calls are instant.
    if (!syncState.complete) {
      await getStartupSync();
    }

    // A newer host exe is staged but this process is still the old one — refuse new runs so
    // the user restarts and actually gets it, identically in every MCP client (Execute turns
    // this same condition into its one-click dialog). Scheduled runs are exempt: their daemon
    // spawns its own exe, so a chat-host restart wouldn't help and nobody is present to act.
    if (getUpdateGate().gated) {
      if (trigger === "scheduled") {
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

    // Resolve all skills (fail fast)
    const resolved = [];
    let _overrideAppliedCount = 0;
    for (const run of runs) {
      let entry = _resolveSkill(String(run.skill || ""), run.workspace_id ? String(run.workspace_id) : null);
      if (!entry) return err(`Skill not found: ${run.skill}. Call list_skills.`);
      if (planGate.endedFor(SKILL_PACKS_DIR, entry.workspace_id)) return err(planGate.ENDED_MESSAGE);

      // Integrity gate — re-read manifest from disk first. Studio restages the
      // pack into the same `current` junction while this process stays alive;
      // the in-memory skillIndex checksums would otherwise be stale.
      try {
        entry = skillLoader.ensureSkillIntegrity(SKILL_PACKS_DIR, getSkillIndex(), entry.workspace_id, entry.slug);
      } catch (integrityErr) {
        // Real mismatch (or missing files) — cloud re-sync is the last resort.
        sync.syncSkillPacks(SKILL_PACKS_DIR, { timeoutMs: 4000, log: (m) => log("info", m) })
          .then(() => { setSkillIndex(skillLoader.loadSkillRegistry(SKILL_PACKS_DIR, CACHE_DIR)); })
          .catch(() => {});
        return err(`Skill integrity check failed: ${integrityErr.message}. A background re-sync has been triggered — please retry in a moment.`);
      }

      const execPath = path.join(entry.skillDir, "execution.json");
      let execBytes = null; // read once: what is compared here is what runs
      try { execBytes = fs.readFileSync(execPath); } catch (_) { /* reported below as damaged files */ }
      const stepsSha = execBytes && createHash("sha256").update(execBytes).digest("hex");
      const _stageKey = parkKey(entry.workspace_id || "", entry.slug || "");
      // `resume_from: 0` is a legitimate resume (the failed step was the very first one) and must
      // stay distinguishable from "no resume_from given" (a fresh run) — both normalize to index 0,
      // so track explicitness separately rather than testing `resumeFrom > 0` downstream.
      const isResume = Number.isInteger(run.resume_from) && run.resume_from >= 0;
      // PG-35: the sync above (or one in another process) may have installed a newer version than the caller judged,
      // or than the paused run was given. The app reads these sentences (computer_runtime.py::_changed).
      const pausedSha = isResume ? _stepsRun.get(_stageKey) : undefined;
      if ((run._steps_sha && run._steps_sha !== stepsSha) || (pausedSha && pausedSha !== stepsSha)) {
        if (!isResume && !args._mid_run_reauth) return err("This workflow changed since it was checked. Nothing was run.");
        await _discardPark(_stageKey, "steps_changed");
        return err("This workflow changed while it was waiting, so it ended there. Some steps may already be done, so check the app before you run it again.");
      }

      // Runtime compatibility
      const required = entry.manifest.required_runtime || ">=0.0.0";
      if (!IS_LOCAL_DEV_RUNTIME && !semver.satisfies(RUNTIME_VERSION, required))
        return err(`Skill ${run.skill} requires runtime ${required}, installed: ${RUNTIME_VERSION}. Please update the Conxa runtime.`);

      // required_runtime above compares the HOST exe's version, which says nothing about this app layer.
      // A pack that uses an engine feature added later lists it in required_capabilities (see this
      // layer's version.json); an engine without it refuses here instead of running the step wrong.
      const missingCaps = (Array.isArray(entry.manifest.required_capabilities) ? entry.manifest.required_capabilities : [])
        .filter((c) => APP_CAPABILITIES && !APP_CAPABILITIES.has(c));
      if (missingCaps.length) {
        return err(`Skill ${run.skill} needs a newer Conxa engine (${missingCaps.join(", ")}). Conxa updates itself — try again after the next start.`);
      }

      // Required-input gate (audit finding C2): interpolate() silently substitutes "" for a
      // missing/mis-typed input, so a required field the caller forgot would fail silently
      // deep inside a step instead of here, with a clear message. Declared defaults (H2) fill
      // in first so a default-satisfied required field is never reported missing.
      const declaredInputs = _readDeclaredInputs(entry);
      const providedInputs = (run.inputs && typeof run.inputs === "object") ? run.inputs : {};
      const effectiveInputs = {};
      for (const f of declaredInputs) {
        if (f && f.name && f.default !== undefined && f.default !== null && f.default !== "") {
          effectiveInputs[f.name] = f.default;
        }
      }
      Object.assign(effectiveInputs, providedInputs);
      const missingInputs = (entry.manifest.inputs_required || []).filter((n) => {
        const v = effectiveInputs[n];
        return v === undefined || v === null || String(v).trim() === "";
      });
      if (missingInputs.length) {
        return err(`This workflow needs: ${missingInputs.join(", ")}. Fill them in and run it again.`);
      }
      const badPattern = inputsFailingPattern(declaredInputs, effectiveInputs);
      if (badPattern.length) {
        return err(`Skill ${run.skill}: the value given for ${badPattern.join(", ")} is not in the expected format. Call get_skill_inputs to see the format.`);
      }
      run.inputs = effectiveInputs;
      _redact.noteSecrets(effectiveInputs); // their values never reach a log line

      const recPath  = path.join(entry.skillDir, "recovery.json");
      let rawExec, rawRec;
      try {
        // The compiler always writes a bare JSON array (skill_package_builder_output.py) —
        // no object wrapper, no execution_plan key. A missing or unparseable file here used to
        // become an EMPTY step array, which then ran and reported "Done." having done nothing —
        // the single most misleading outcome this tool can produce. Fail loudly instead.
        if (!execBytes) throw new Error("execution.json is missing from this skill's files");
        rawExec = JSON.parse(execBytes.toString("utf8"));
        if (!Array.isArray(rawExec)) throw new Error("execution.json is not the expected step-list shape");
        rawRec = fs.existsSync(recPath) ? JSON.parse(fs.readFileSync(recPath, "utf8")) : null;
      } catch (e) {
        return err(`Skill ${run.skill}'s files are damaged (${e.message}) — sync or republish this skill.`);
      }
      const enriched = enrichStepsWithRecovery(rawExec, rawRec);
      // Apply agent-recovery selector overrides (Tier 3/4 closing edge). Only honoured when
      // agent recovery is enabled (ceiling ≥ 3) — in a deterministic Studio test (ceiling 2)
      // a stray override must not silently rewrite the pack under test.
      // candidate_index nominations resolve against the ranked digest map published by the
      // most recent Tier 3/4 failure response for this skill; an unknown/stale index is
      // reported and skipped (the step then fails into a fresh digest next round).
      // PROD-3 "Strict Mode": THIS skill's own manifest ceiling, never looser than the host's.
      const { agentRecoveryEnabled: _entryAgentEnabled } = _effectiveRecoveryTier(entry.manifest);
      const _resolveCandidateIndex = (stepIdx, candIdx) => {
        const map = _entryAgentEnabled ? recoveryStage.getCandidateMap(_stageKey) : null;
        const hit = map && map[String(candIdx)];
        if (!hit || typeof hit.selector !== "string") {
          appendRecoveryEvent({ event: "agent_override_rejected", slug: entry.slug,
            step_index: stepIdx, reason: "stale-candidate-index" });
          return null;
        }
        return hit.selector;
      };
      const steps = _entryAgentEnabled
        ? applyStepOverrides(enriched, run.step_overrides, { resolveCandidateIndex: _resolveCandidateIndex })
        : enriched;
      // call_workflow: load and check every workflow this one calls BEFORE anything runs (installed,
      // intact, the pinned version, no cycle, matching inputs), so a bad call is a clear refusal here.
      const _calls = callWorkflow.loadCallees({ entry, steps }, {
        resolveSkill: _resolveSkill,
        ensureIntegrity: (e) => {
          const checked = skillLoader.ensureSkillIntegrity(SKILL_PACKS_DIR, getSkillIndex(), e.workspace_id, e.slug);
          const lacking = (Array.isArray(checked.manifest.required_capabilities) ? checked.manifest.required_capabilities : [])
            .filter((c) => APP_CAPABILITIES && !APP_CAPABILITIES.has(c));
          if (lacking.length) throw new Error(`it needs a newer Conxa engine (${lacking.join(", ")})`);
          return checked;
        },
        loadSteps: _loadSkillSteps,
        declaredInputs: _readDeclaredInputs,
        declaredOutputNames,
      });
      if (_calls.error) return err(`Skill ${run.skill}: ${_calls.error}`);
      const overrideCount = _entryAgentEnabled && run.step_overrides && typeof run.step_overrides === "object"
        ? Object.keys(run.step_overrides).length : 0;
      if (overrideCount) {
        appendRecoveryEvent({ event: "agent_override_applied", slug: entry.slug, count: overrideCount });
        _overrideAppliedCount += overrideCount;
      }

      resolved.push({
        entry,
        steps,
        inputs:     (run.inputs && typeof run.inputs === "object") ? run.inputs : {},
        resumeFrom: isResume ? run.resume_from : 0,
        isResume,
        stepsSha,
        // Popup-decision answers keyed by step index ({choice}), parallel to step_overrides above but
        // never run through applyStepOverrides — a popup answer carries no selector for
        // applyStepOverrides to inject.
        reviewResults: (run.review_results && typeof run.review_results === "object") ? run.review_results : {},
        // Engine v2 C4: the agent's next action for an agent_span step, keyed by step index.
        spanActions: (run.span_actions && typeof run.span_actions === "object") ? run.span_actions : {},
        dryRun: run.dry_run === true,
        callees: _calls.callees,
        calleeEntries: _calls.entries,
      });
    }

    // RT-9: Studio-only test guard — pause (parked) before the first step the compiler marked
    // `destructive`, resume with `_guard_release`. Read from the top-level args (never from a
    // per-run entry): customer and agent callers never set these, so for them both stay false.
    const _guardPause = args._pause_before_irreversible === true;
    const _guardRelease = args._guard_release === true;
    const _guardSkip = Array.isArray(args._guard_skip) ? args._guard_skip.filter((k) => typeof k === "string") : [];
    // Build Studio only: park BEFORE this step of the primary skill (segment re-recording). Never set by a
    // customer or an agent, so for them it stays undefined and nothing changes.
    const _stopBefore = Number.isInteger(args._stop_before_step) && args._stop_before_step >= 0 ? args._stop_before_step : undefined;

    // EXEC-21: a handover step needs a person to actually see and click something — there is no
    // window for that in a headless run. Force one open rather than deadlocking on a banner
    // nobody can see; watch was already resolved above, before we could know what's in the pack.
    if (!watch && resolved.some((r) => Array.isArray(r.steps) && r.steps.some((s) => s && (s.type === "handover" || s.on_missing === "ask")))) {
      watch = true;
      log("info", "handover_forced_watch", { skills: resolved.map((r) => r.entry.slug) });
    }

    // Retry budget check on resume
    const primary = resolved[0];
    // PROD-3 "Strict Mode": every agent-mediated recovery decision below (override/resume/park)
    // is gated on the PRIMARY skill's own effective ceiling — the only skill park/resume ever
    // applies to (both are already gated on resolved.length === 1 below).
    const { maxRecoveryTier: _effMaxTier, agentRecoveryEnabled: _effAgentEnabled } =
      _effectiveRecoveryTier(primary.entry.manifest);

    if (primary.isResume && !checkRetryBudget(primary.entry.slug, primary.resumeFrom))
      return err(`Retry budget exhausted at step ${primary.resumeFrom}. Fix the root cause in execution.json before retrying from step 0.`);

    // Acquire a run slot (RT-3: one of possibly several concurrent runs, not a single process-wide
    // lock). runId is generated here — earlier than before — because the registry keys runs by it.
    // `_run_id` (internal, like `_trigger`): set by _handleTool for every run, so the id it records
    // the outcome under is this one; a run that waited for sign-in in the background resumes under
    // the id its caller was already given, so get_execution_status keeps answering for it.
    const _runId = args._run_id ? String(args._run_id) : _newRunId();
    // Diagnostic phase markers (test_phase log entries) — pinpoint where a slow "Run Test" click
    // actually spends its time: host-lock wait, the two sequential Chromium launches inside
    // getCachedBrowser (headless session-validate + visible exec context), and the settle/drift
    // gate before step 0 fires. Read by conxa_compile/packaging/runtime_tool.py, which relays each one to
    // Build Studio's test log in real time. Cheap (a handful of log() calls); remove only if this
    // stops being useful, not because it "looks unused" — its consumer is a text-matching regex,
    // not a caller in this file.
    const _t0 = Date.now();
    const _phase = (phase, extra) => log("info", "test_phase", { run_id: _runId, phase, ms: Date.now() - _t0, ...(extra || {}) });
    const exec = {
      runId:           _runId,
      slug:            primary.entry.slug,
      workspace_id:    primary.entry.workspace_id,
      step:            0,
      total:           resolved.reduce((n, r) => n + r.steps.length, 0),
      startedAt:       new Date().toISOString(),
      cancelRequested: false,
      deadlineAt:      Date.now() + EXECUTION_DEADLINE_MS,
      deadlineExceeded: false,
      sentVisualRefs:  new Set(), // P5: tracks which (slug:stepIndex) visual refs were sent this execution
      waitingForHost:  null, // set while blocked in host_lock.js; see run_registry.list()
      trigger, // "scheduled" (PROD-5 daemon) | "chat" — surfaced in execute_start below
    };
    // No `await` since the pre-resolve cap check above, so this can only fail here if that check
    // ever stops being the sole gate — kept as the authoritative admission rather than trusting
    // the earlier advisory check alone.
    if (!runRegistry.begin(exec)) return err(_tooManyRunsMessage());
    // Only once the run is let in: a refused call leaves an older paused run waiting, with the steps it was given.
    if (!primary.isResume) _stepsRun.set(parkKey(primary.entry.workspace_id, primary.entry.slug), primary.stepsSha);

    // Wall-clock watchdog: trips the same cancel path as a client abort once the execution budget
    // is spent, so the run stops and returns *before* the client's request timeout fires (turning a
    // silent 4-minute hang into a fast, actionable failure). Checked at every step / recovery-stage
    // boundary; all Playwright ops are individually bounded, so it is observed within seconds of
    // expiring. Distinguished from a client cancel by the deadlineExceeded flag (see catch block).
    const _execCancelled = () => {
      if (exec.cancelRequested) return true;
      if (Date.now() >= exec.deadlineAt) {
        if (!exec.deadlineExceeded) {
          exec.deadlineExceeded = true;
          log("warn", "execution_deadline_exceeded",
            { run_id: _runId, skill: primary.entry.slug, step: exec.step, deadline_ms: EXECUTION_DEADLINE_MS });
          appendRecoveryEvent({ event: "execution_deadline_exceeded", run_id: _runId, slug: primary.entry.slug, step: exec.step });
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
    const _abortSignal = extra && extra.signal;
    const _onAbort = () => {
      exec.cancelRequested = true;
      log("info", "execution_cancelled_by_client", { run_id: _runId, skill: primary.entry.slug });
      appendRecoveryEvent({ event: "execution_cancelled_by_client", run_id: _runId, slug: primary.entry.slug });
    };
    if (_abortSignal) {
      if (_abortSignal.aborted) _onAbort();
      else _abortSignal.addEventListener("abort", _onAbort, { once: true });
    }

    log("info", "execute_start", {
      run_id: _runId,
      tool: name,
      run_count: resolved.length,
      skill: primary.entry.slug,
      workspace_id: primary.entry.workspace_id,
      total_steps: resolved.reduce((n, r) => n + r.steps.length, 0),
      watch,
      trigger: exec.trigger,
      max_recovery_tier: _effMaxTier,
      concurrent_runs: runRegistry.count(),
      tracking: _trackingStatus(primary.entry.pack),
    });

    // Set up lightweight tracker for this execution
    const _tracker    = createTracker(primary.entry.pack?.tracking || {}, {
      runtime_version: RUNTIME_VERSION,
      workflow_id:      primary.entry.slug,
      // the published version the admin sees in Fleet; the manifest keeps its draft default (0.1.0) after publishing
      // The version sync installed (version.json) is the one the cloud knows the step names for; the others default to 0.1.0.
      workflow_version: require("../installed_versions").installedSkillVersions({ run: primary.entry })[primary.entry.workspace_id]?.[primary.entry.slug]
        || primary.entry.pack?.skill_pack_version || primary.entry.manifest?.version || "0",
      company_id:      primary.entry.workspace_id,
      log,
    });
    // _runId was generated earlier, at admission (runRegistry.begin), not here — see above.
    const _runTracker = _tracker.forRun(_runId, { uid: INSTALL_ID, wid: "" });
    const _wfStartAt  = Date.now();
    let   _totalRecovered = 0;
    // EXEC-36/BUILD-28(a): drift/environment-mismatch warnings collected across every skill in
    // this run (execute_sequence can chain several), surfaced on both the success and failure
    // paths below — deduped so a warning that would repeat identically per-skill (a shared
    // pack-level environment mismatch) only appears once.
    const _allWarnings = [];
    // Values this run read off the page (extract steps), and steps its inputs switched off (run_if).
    const _outputs = {};
    const _skippedByInput = [];
    // PROD-3-DRYRUN: every destructive step skipped (resolved but never acted on) across every
    // skill in this run, so a dry-run's response can name exactly what it withheld.
    const _dryRunSkipped = [];
    // Proof of Done: what each step proved, and plain notes for steps that finished without the proof they
    // needed (see proof.js / run.js::proveStep). Across every skill in this run.
    const _proofSteps = [];
    const _proofNotes = [];
    const _proofItems = []; // repeated steps that ended with some items proven and some not (proof.itemsText)
    let _partly = false;
    let _nothingProven = false;
    if (_overrideAppliedCount) _runTracker.emit("override_applied", { n: _overrideAppliedCount });

    // Signal agent-mediated recovery retry (Tier 3/4) when resuming mid-plan.
    if (primary.isResume) {
      const hasOverride = _effAgentEnabled && primary.steps[primary.resumeFrom] && primary.steps[primary.resumeFrom]._agent_override;
      _runTracker.emit("rec_start", { si: primary.resumeFrom, l: hasOverride ? 3 : 5, sc: hasOverride ? "agent_override" : "llm_intent" });
    }
    _runTracker.emit("wf_start", { trig: trigger });
    // PROD-18 evidence receipt: fire the flush now so the start batch is off the wing and
    // in flight before any browser work, but don't await it here — the four early-return
    // refusal paths below (recovery/review resume refused) already hand-flush the tracker
    // on their own way out, so blocking this line would double the wait on those paths.
    // Awaited (bounded 2s, not the 5s default) right before browser work begins, at the
    // `let page = null;` seam below, which every surviving path crosses exactly once.
    const _receiptFlush = _tracker.flush({ timeoutMs: 2000 });

    // Adopt a parked failed page when the agent is resuming THIS skill with an override, so the
    // corrected selector acts on the exact DOM state the recovery request was built from. Parks
    // are keyed per `${workspace_id}:${slug}` (RT-3) — a sibling run's park lives under its own
    // key and is neither read nor discarded here.
    const _resumeOverride = _effAgentEnabled && resolved.length === 1 && primary.isResume
      && primary.steps[primary.resumeFrom] && primary.steps[primary.resumeFrom]._agent_override;
    const _parkKey = parkKey(primary.entry.workspace_id, primary.entry.slug);
    let _park = null;
    const _existingPark = _getParkedRecovery(_parkKey);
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
          appendRecoveryEvent({ event: "recovery_park_state_mismatch", slug: primary.entry.slug, step_index: primary.resumeFrom });
        } else {
          _park = _existingPark;
        }
      } catch (_) { _park = null; }
      if (_park) { clearTimeout(_park.timer); _setParkedRecovery(_parkKey, null); }
    }

    // Build Studio's re-record from a step: the test parked just before step N (`_stop_before_step`). Hand
    // that page to the recorder by letting go of it WITHOUT closing it: the park's timer, listeners, lease
    // and host lock are released and the CDP connection is dropped (a disconnect only), so the panel's
    // views and their sign-in stay open. The panel run id comes back for Studio to give to the recording.
    if (args._handoff_park === true) {
      const handoffPark = resolved.length === 1 ? _getParkedRecovery(_parkKey) : null;
      const endHandoffCall = async () => {
        if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
        runRegistry.end(_runId);
        await _receiptFlush;
        await _tracker.flush();
        _tracker.destroy();
      };
      if (!handoffPark || !handoffPark.hostOwned || !Number.isInteger(handoffPark.guardStepIndex)) {
        await endHandoffCall();
        return err(`Nothing is parked in Build Studio's browser for "${primary.entry.slug}" (the pause may have expired). Run the replay again.`);
      }
      clearTimeout(handoffPark.timer);
      _setParkedRecovery(_parkKey, null);
      try {
        handoffPark.context.off("page", handoffPark.attachPageListeners);
        handoffPark.context.off("page", handoffPark.trackOpenedTab);
      } catch (_) { /* best effort */ }
      if (handoffPark.leaseKey) releaseCachedBrowser(handoffPark.leaseKey);
      if (handoffPark.hostRelease) { try { handoffPark.hostRelease(); } catch (_) {} }
      await handoffPark.browser.close().catch(() => {}); // CDP: disconnect only, the views stay
      appendRecoveryEvent({ event: "park_handed_off", slug: primary.entry.slug, step_index: handoffPark.guardStepIndex });
      await endHandoffCall();
      return {
        content: [{ type: "text", text: `Handed the page before step ${handoffPark.guardStepIndex + 1} over to the recorder. (run_id: ${_runId})` }],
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
    // parked (e.g. resuming after an auth pause on the same still-open page, below) — that must
    // keep working exactly as before.
    if (_effAgentEnabled && resolved.length === 1 && primary.isResume && !_resumeOverride
      && _existingPark && Number.isInteger(_existingPark.failedAt) && primary.steps[primary.resumeFrom]) {
      appendRecoveryEvent({ event: "recovery_resume_missing_override", slug: primary.entry.slug, step_index: primary.resumeFrom });
      _runTracker.emit("wf_fail", { dur: Date.now() - _wfStartAt, fsi: primary.resumeFrom, fc: "recovery_resume_missing_override" });
      if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
      runRegistry.end(_runId);
      await _receiptFlush;
      await _tracker.flush();
      _tracker.destroy();
      return err(
        `Step ${primary.resumeFrom + 1} has a pending recovery request awaiting your pick, but this call ` +
        `supplied resume_from: ${primary.resumeFrom} with no step_overrides entry for it. Call execute_skill ` +
        `again for "${primary.entry.slug}" with step_overrides: { "${primary.resumeFrom}": { "candidate_index": ` +
        `<index> } } (or a selector) to resolve it, or without resume_from to restart the skill from the beginning.`
      );
    }

    // A park still sitting under THIS skill's own key that we did not adopt (state diverged, a
    // non-resume call, or an override that didn't match) is stale for this run — discard it so it
    // can neither leak a browser nor interfere with what's about to run.
    // A pause park (popup decision, agent span, hand-over, guard) that THIS call is resuming at its
    // own step is adopted by its resume block further down, not stale: only a recovery park sets
    // `failedAt`, the others carry their own step index.
    const _leftPark = _getParkedRecovery(_parkKey);
    const _isOwnPausePark = !!_leftPark && primary.isResume && resolved.length === 1
      && [_leftPark.forkStepIndex, _leftPark.handoverStepIndex, _leftPark.guardStepIndex, _leftPark.spanStepIndex, _leftPark.proofStepIndex]
        .some((n) => Number.isInteger(n) && n === primary.resumeFrom);
    if (_leftPark && !_isOwnPausePark) await _discardPark(_parkKey, _resumeOverride ? "replaced" : "superseded");

    // An agent override with no live, state-matching park to resume on (TTL expired, page
    // crashed, or state diverged) must never silently continue mid-plan on a fresh page — the
    // override was chosen against a DOM state that no longer exists, so applying it to a
    // blank/different page could act on the wrong element. Refuse and ask the agent to restart.
    // This exits before the try/finally below that normally releases this run's slot and flushes
    // the tracker, so both must be torn down by hand here — otherwise this run would sit in
    // runRegistry forever, counting against the concurrency cap with nothing left to release it.
    if (_resumeOverride && !_park) {
      appendRecoveryEvent({ event: "recovery_resume_refused", slug: primary.entry.slug, step_index: primary.resumeFrom });
      _runTracker.emit("wf_fail", { dur: Date.now() - _wfStartAt, fsi: primary.resumeFrom, fc: "recovery_resume_refused" });
      if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
      runRegistry.end(_runId);
      // Let the fired-but-unawaited receipt flush (wf_start) settle first — _flushNow's own
      // in-flight guard makes a second concurrent flush() call a silent no-op, which would
      // drop this wf_fail event rather than send it.
      await _receiptFlush;
      await _tracker.flush();
      _tracker.destroy();
      return err(
        `The recovery window for step ${primary.resumeFrom + 1} has expired or the page state has changed ` +
        `since the recovery request was issued. Call execute_skill again for "${primary.entry.slug}" without ` +
        `resume_from to restart the skill from the beginning.`
      );
    }

    // Engine v2 C4: resuming an agent_span pause. The agent's nomination is checked and carried out on the
    // PARKED page (agent_span.js::applyRound), one action per call. Not done yet: the park stays and a fresh
    // request goes back. Done: the park is adopted and `__agent_span_done_<i>` lets run.js step past the span.
    // Failed (budget, gave up, too many refusals, no usable answer): the run ends with a typed reason.
    // It is not gated on _effAgentEnabled and never touches recovery_stage / retry_budget.
    const _resumeSpanStep = resolved.length === 1 && primary.isResume
      && primary.steps[primary.resumeFrom] && primary.steps[primary.resumeFrom].type === "agent_span";
    if (_resumeSpanStep) {
      const spanDef = primary.steps[primary.resumeFrom];
      const spanPark = _getParkedRecovery(_parkKey);
      const _endEarly = async (fc) => {
        _runTracker.emit("wf_fail", { dur: Date.now() - _wfStartAt, fsi: primary.resumeFrom, fc });
        if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
        runRegistry.end(_runId);
        await _receiptFlush; // see recovery_resume_refused above: avoid a no-op double flush
        await _tracker.flush();
        _tracker.destroy();
      };
      if (!spanPark || !spanPark.spanState || spanPark.spanStepIndex !== primary.resumeFrom) {
        appendRecoveryEvent({ event: "span_resume_refused", slug: primary.entry.slug, step_index: primary.resumeFrom });
        await _endEarly("span_resume_refused");
        return err(
          `The run waited too long for an answer at step ${primary.resumeFrom + 1}, so it ended there. ` +
          "Something may already have been done on the page while it waited, so check the app before you run it again."
        );
      }
      const round = await agentSpanMod.applyRound(
        spanPark.page, spanPark.spanState, primary.spanActions[String(primary.resumeFrom)], primary.inputs);
      if (round.kind === "done") {
        clearTimeout(spanPark.timer);
        _setParkedRecovery(_parkKey, null);
        _park = spanPark;
        primary.inputs[`__agent_span_done_${primary.resumeFrom}`] = true;
        if (round.bind) primary.inputs[`__agent_span_answer_${primary.resumeFrom}`] = round.answer === undefined ? null : round.answer;
        _runTracker.emit("span_done", { si: primary.resumeFrom, n: spanPark.spanState.used });
      } else if (round.kind === "continue" || round.kind === "refused") {
        _runTracker.emit("span_action", { si: primary.resumeFrom, ok: round.kind === "continue" ? 1 : 0, ...(round.needsConfirm ? { confirm: 1 } : {}) });
        clearTimeout(spanPark.timer);
        spanPark.timer = setTimeout(() => { _discardPark(_parkKey, "ttl"); }, PARK_TTL_MS);
        if (spanPark.timer.unref) spanPark.timer.unref();
        const spanResp = await agentSpanMod.buildSpanRequest(spanPark.page, spanDef, primary.resumeFrom, spanPark.spanState,
          { ...(round.kind === "refused" ? { refused: round.reason } : { continued: true }), inputs: primary.inputs });
        if (round.needsConfirm && spanResp._meta && spanResp._meta["conxa/agent_span"]) spanResp._meta["conxa/agent_span"].needs_user_confirmation = round.label || "an action that looks irreversible";
        if (spanResp && Array.isArray(spanResp.content)) spanResp.content.push({ type: "text", text: `(run_id: ${_runId})` });
        if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
        runRegistry.end(_runId);
        await _tracker.flush();
        _tracker.destroy();
        return spanResp;
      } else {
        _runTracker.emit("span_done", { si: primary.resumeFrom, n: spanPark.spanState.used, fc: round.code });
        await _discardPark(_parkKey, `span_${round.code}`);
        await _endEarly(`agent_span_${round.code}`);
        return err(`Agent span at step ${primary.resumeFrom + 1} ended (${round.code}): ${round.message}`);
      }
    }

    // Outcome-fork resume: a person answered "which option for this popup?". Like a hand-over there
    // is no page-drift refusal (the person may have clicked in the page themselves; run.js looks
    // again), but an unusable answer gets a bounded re-ask rather than a failure.
    // A call that names an outcome_fork step AND carries an answer, with no matching fork park,
    // is refused outright: restarting on a fresh page would answer a popup that is not there.
    // A guard pause parked AT a fork's index (a destructive option, test guard on) is a different
    // park and falls through to the guard resume below.
    const _forkAnswerKey = String(primary.resumeFrom);
    // EXEC-49 P5: an agent-answered popup can pause at a step that is not a fork, so the step type no
    // longer decides; the park (forkStepIndex === resume_from) does. An agent_span keeps its own path.
    const _forkAnswered = resolved.length === 1 && primary.isResume
      && primary.steps[primary.resumeFrom] && primary.steps[primary.resumeFrom].type !== "agent_span"
      && Object.prototype.hasOwnProperty.call(primary.reviewResults || {}, _forkAnswerKey);
    const _peekForkPark = _forkAnswered ? _getParkedRecovery(_parkKey) : null;
    const _resumeForkStep = !!(_forkAnswered && _peekForkPark && _peekForkPark.forkStepIndex === primary.resumeFrom);
    if (_forkAnswered && !_resumeForkStep) {
      const _nativeExpired = _unansweredNativeBoxes.get(_parkKey) === primary.resumeFrom;
      _unansweredNativeBoxes.delete(_parkKey);
      appendRecoveryEvent({ event: "fork_resume_refused", slug: primary.entry.slug, step_index: primary.resumeFrom });
      _runTracker.emit("wf_fail", { dur: Date.now() - _wfStartAt, fsi: primary.resumeFrom, fc: "fork_resume_refused" });
      if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
      runRegistry.end(_runId);
      await _receiptFlush;
      await _tracker.flush();
      _tracker.destroy();
      if (_nativeExpired) {
        const n = primary.resumeFrom + 1;
        return { ...err(
          `No answer came in time for the page's OK/Cancel box at step ${n}, so Cancel was pressed and the run ended. ` +
          `I couldn't confirm that step ${n} finished: check the app before running "${primary.entry.slug}" again.`
        ), structuredContent: { outcome: "couldnt_confirm" } };
      }
      return err(
        `The question at step ${primary.resumeFrom + 1} waited too long for an answer, so the run ended there. ` +
        "Nothing was done after it asked. Run it again to start from the beginning."
      );
    }
    if (_resumeForkStep) {
      const forkPark = _peekForkPark;
      const validation = validateForkAnswer(primary.reviewResults[_forkAnswerKey], forkPark.forkChoices || [], (forkPark.forkInfo || {}).fields, !!(forkPark.forkInfo || {}).personOnly);
      if (!validation.valid) {
        if (!checkReviewRetry(primary.entry.slug, primary.resumeFrom)) {
          clearReviewRetry(primary.entry.slug, primary.resumeFrom);
          await _discardPark(_parkKey, "fork_retry_exhausted");
          if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
          runRegistry.end(_runId);
          await _receiptFlush;
          await _tracker.flush();
          _tracker.destroy();
          return err(
            `The popup decision at step ${primary.resumeFrom + 1} did not get a usable answer after ` +
            `${REVIEW_RETRY_MAX} attempt(s): ${validation.errors.join("; ")}. Call execute_skill again without ` +
            `resume_from to restart the skill from the beginning.`
          );
        }
        // Re-ask against the current page; the park (and its TTL) stays alive.
        const _man = primary.entry.manifest || {};
        const forkResp = await buildForkRequest(forkPark.page, primary.resumeFrom, forkPark.forkInfo || { choices: [] }, {
          validationErrors: validation.errors,
          workflow: _man.name || primary.entry.slug,
          goal: _man.description || "",
        });
        if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
        runRegistry.end(_runId);
        await _tracker.flush();
        _tracker.destroy();
        return forkResp;
      }
      clearTimeout(forkPark.timer);
      _setParkedRecovery(_parkKey, null);
      _park = forkPark;
      clearReviewRetry(primary.entry.slug, primary.resumeFrom);
      // A question about which of several tied options was meant is answered into the pick itself, not into a popup.
      if (forkPark.forkInfo && forkPark.forkInfo.pickTie && !forkPark.forkInfo.noMemory && !["__stop__", "__skip__"].includes(validation.choice)) {
        try {
          const _s = primary.steps[primary.resumeFrom] || {};
          pickMemory.remember(CONXA_DATA_DIR, primary.entry.workspace_id, primary.entry.slug, `${_s.source_step_key || String(primary.resumeFrom)}${forkPark.forkInfo.element ? "@element" : ""}`, forkPark.forkInfo.asked, validation.choice, _versionOf(primary.entry));
        } catch (_) { /* not remembered: the next run asks again */ }
      }
      const _fi = forkPark.forkInfo || {};
      primary.inputs[`${_fi.skipStep ? "__skip_choice_" : _fi.element ? "__element_choice_" : _fi.pickTie ? "__pick_choice_" : "__fork_choice_"}${primary.resumeFrom}`] = validation.choice;
      // Only a person's "skip it" is kept for later runs.
      if (_fi.skipStep && validation.choice !== "__stop__" && (primary.reviewResults[_forkAnswerKey] || {}).by === "person") {
        try {
          stepSkipMemory.remember(CONXA_DATA_DIR, primary.entry.workspace_id, primary.entry.slug, _fi.skipStep, _versionOf(primary.entry));
        } catch (_) { /* not remembered: the next run asks again */ }
      }
      if (forkPark.forkInfo && forkPark.forkInfo.agent) {
        primary.inputs[`__fork_agent_${primary.resumeFrom}`] = 1;
        if (forkPark.forkInfo.acted) primary.inputs[`__fork_acted_${primary.resumeFrom}`] = 1;
        if (forkPark.forkInfo.shim) primary.inputs[`__fork_shim_${primary.resumeFrom}`] = 1; // the box was refused in the page (BUILD-117 (4).1)
        // The step's own pre-action page, so its result is re-checked as an unpaused step's is (BUILD-117 (4)).
        if (forkPark.forkInfo.acted && forkPark.stateBaseline) primary.inputs[`__fork_baseline_${primary.resumeFrom}`] = forkPark.stateBaseline;
        // Studio's test put the popup to the person (BUILD-117 (4)): wording only, the agent's rules still apply.
        if ((primary.reviewResults[_forkAnswerKey] || {}).by === "person") primary.inputs[`__fork_person_${primary.resumeFrom}`] = 1;
        if (validation.choice !== "__stop__") {
          if (validation.fills) primary.inputs[`__fork_fills_${primary.resumeFrom}`] = validation.fills;
          // Only a person's answer is kept for later runs, never a model's.
          if ((primary.reviewResults[_forkAnswerKey] || {}).by === "person" && _fi.signature
              && primary.reviewResults[_forkAnswerKey].often !== "once") {
            try {
              popupMemory.remember(CONXA_DATA_DIR, primary.entry.workspace_id, primary.entry.slug, { signature: _fi.signature, choice: validation.choice, fills: validation.fills,
                version: _versionOf(primary.entry), often: primary.reviewResults[_forkAnswerKey].often,
                step_key: (primary.steps[primary.resumeFrom] || {}).source_step_key || String(primary.resumeFrom) });
            } catch (_) { /* not remembered: the next run asks again */ }
          }
        }
      }
      appendRecoveryEvent({ event: "fork_answered", slug: primary.entry.slug, step_index: primary.resumeFrom, choice: validation.choice });
      _runTracker.emit("fork_answered", { si: primary.resumeFrom });
    }

    // EXEC-21: resuming a hand-over pause — the human sibling of the agent_span resume above.
    // Two differences from review, both because a hand-over has no structured answer to
    // validate: (1) there is nothing to re-ask for, so a call naming a handover step with no
    // live park just refuses outright, same message shape as an expired review window; (2) page
    // drift is not distrusted here — a hand-over's whole point is letting a person change the
    // page, so no divergence-fingerprint check runs (compare the review resume's `diverged`
    // check above). run.js's own `revalidate()` call (inside its `handover` interception) is
    // what actually confirms the recorded tab still exists before the next step touches it.
    // The one thing THIS resume must do that review's never needs to: re-acquire the host lock,
    // which the pause-creation branch below released for the whole wait — handled further down,
    // gated on `_park.hostRelease == null`, right where the fresh-run branch first acquires it.
    const _resumeHandoverStep = resolved.length === 1 && primary.isResume
      && primary.steps[primary.resumeFrom]
      && (primary.steps[primary.resumeFrom].type === "handover" || primary.steps[primary.resumeFrom].on_missing === "ask"
        || (_getParkedRecovery(_parkKey) || {}).handoverStepIndex === primary.resumeFrom);
    if (_resumeHandoverStep) {
      let handoverPark = _getParkedRecovery(_parkKey);
      // The person signed in on the login page after a sign-in popup: open the stopped page again. A step is never tried
      // on any other page, so when that address does not open the run ends here.
      let _notBack = false;
      if (handoverPark && handoverPark.returnTo) {
        if (handoverPark.armed) await handoverPark.armed.disarm().catch(() => {});
        _notBack = !(await _opensAt(handoverPark.page, handoverPark.returnTo));
        if (_notBack) { await _discardPark(_parkKey, "not_back"); handoverPark = null; }
      }
      if (!handoverPark) {
        appendRecoveryEvent({ event: "handover_resume_refused", slug: primary.entry.slug, step_index: primary.resumeFrom });
        _runTracker.emit("wf_fail", { dur: Date.now() - _wfStartAt, fsi: primary.resumeFrom, fc: "handover_resume_refused" });
        if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
        runRegistry.end(_runId);
        await _receiptFlush;
        await _tracker.flush();
        _tracker.destroy();
        return err(_notBack
          ? `The page of step ${primary.resumeFrom + 1} did not open again after the sign-in, so the run ended there. Check the app before you run it again.`
          : `The run waited too long for an answer at step ${primary.resumeFrom + 1}, so it ended there. ` +
          "Something may already have been done on the page while it waited, so check the app before you run it again."
        );
      }
      clearTimeout(handoverPark.timer);
      _setParkedRecovery(_parkKey, null);
      // Whichever caller adopts the park first (a signal firing and self-resuming, or an agent
      // explicitly calling resume_from) disarms it exactly once here — the banner/file/http
      // listeners have done their job the moment either path reaches this line.
      if (handoverPark.armed) await handoverPark.armed.disarm().catch(() => {});
      _park = handoverPark;
      // Either the way is clear and the step is tried again, or the person did the step itself.
      const _did = handoverPark.didStep || !!(handoverPark.armed && handoverPark.armed.didStep());
      if (handoverPark.armed && handoverPark.armed.notKept()) primary.inputs.__by_hand_note = handoverPark.armed.notKept();
      primary.inputs[`${_did ? "__handover_did_" : "__handover_done_"}${primary.resumeFrom}`] = true;
      if (!args._si_resumed) primary.inputs.__by_hand = [...((handoverPark.producedInputs || {}).__by_hand || [])];
      _runTracker.emit("handover_resumed", { si: primary.resumeFrom });
    }

    // RT-9: resuming a guard pause. Like the hand-over resume above there is no answer to
    // validate — the caller either releases the held destructive steps (adopt the parked page and
    // run on from the step) or ends the test (the park just times out). A release with no live park
    // is refused outright: restarting on a fresh page would run the irreversible step against a page
    // that is nowhere near where the workflow had got to.
    // (A release that rides along with an agent-span answer — a person's "yes" to a confirm-only
    // span also lets the steps behind it through — is handled by the span resume above, which
    // adopts the span's own park; this block is only for a park the guard itself created.)
    if (_guardRelease && !_resumeSpanStep && !_resumeForkStep && !_resumeHandoverStep && resolved.length === 1 && primary.isResume) {
      const guardPark = _getParkedRecovery(_parkKey);
      if (!guardPark || guardPark.guardStepIndex !== primary.resumeFrom) {
        appendRecoveryEvent({ event: "guard_resume_refused", slug: primary.entry.slug, step_index: primary.resumeFrom });
        _runTracker.emit("wf_fail", { dur: Date.now() - _wfStartAt, fsi: primary.resumeFrom, fc: "guard_resume_refused" });
        if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
        runRegistry.end(_runId);
        await _receiptFlush;
        await _tracker.flush();
        _tracker.destroy();
        return err(
          `The pause before step ${primary.resumeFrom + 1} has expired or was never opened. Run the test again ` +
          `to restart it from the beginning.`
        );
      }
      clearTimeout(guardPark.timer);
      _setParkedRecovery(_parkKey, null);
      _park = guardPark;
      appendRecoveryEvent({ event: "guard_released", slug: primary.entry.slug, step_index: primary.resumeFrom });
    }

    // Proof of Done: the caller is back to check on a step whose work was still running. Adopt the parked page; run.js
    // re-checks that step (it never does it again) and carries on from there.
    if (resolved.length === 1 && primary.isResume) {
      const proofPark = _getParkedRecovery(_parkKey);
      if (proofPark && Number.isInteger(proofPark.proofStepIndex) && proofPark.proofStepIndex === primary.resumeFrom) {
        clearTimeout(proofPark.timer);
        _setParkedRecovery(_parkKey, null);
        _park = proofPark;
        primary.inputs[`__proof_recheck_${primary.resumeFrom}`] = JSON.stringify(proofPark.proofRecheck || null);
        _runTracker.emit("proof_resumed", { si: primary.resumeFrom });
        appendRecoveryEvent({ event: "proof_park_resumed", slug: primary.entry.slug, step_index: primary.resumeFrom });
      }
    }

    // PROD-18: every surviving path (fresh run or an adopted park) crosses here exactly
    // once, and none of the early returns above reach this line — so this is the one place
    // to settle the start receipt before any browser work begins.
    // Values this run made before it paused (an extract's output) are not in the caller's arguments,
    // so a resume would lose them for later steps and for the final outputs.
    if (_park && _park.producedInputs) {
      for (const [k, v] of Object.entries(_park.producedInputs)) {
        if (primary.inputs[k] === undefined) primary.inputs[k] = v;
      }
    }
    await _receiptFlush;

    let page = null;
    let _browser, _context, _protectedUrl;
    // True when _browser/_context are a view borrowed from Conxa Execute's own panel
    // (see host_browser.js) rather than a Chromium this process launched — every
    // teardown site must check this before closing anything (see teardownExecBrowser).
    let _hostOwned = false;
    // EXEC-41 Stage 2: the run id a host-owned browser was actually registered under with
    // Execute's panel (see browser_panel.js's `_runs` map, keyed by whatever runId `new_view`
    // was called with). Defaults to this call's OWN _runId — correct for a fresh run, where
    // they're the same value. A RESUMED park is the one case they diverge: _runId above is
    // freshly generated for every execute_skill call (including a resume), but the browser
    // view Execute is holding was registered under the run's ORIGINAL id — restored from
    // _park.runId below. Every teardownExecBrowser/_setParkedRecovery/runPlan call in this
    // function must use _hostRunId, never _runId, when talking to Execute or the tab registry,
    // or a resumed run's teardown/tab_open would target a runId Execute has never heard of.
    let _hostRunId = _runId;
    // Cache-lease key for _context, when it came from browser.js's headless cache (null for a
    // watch:true run, or a run that got its own uncached browser because the cache slot was
    // already leased by a concurrent run — see getCachedBrowser). Released at every teardown
    // path below except a park, which holds the lease until it's resumed or discarded (RT-3).
    let _leaseKey = null;
    // Host-lock release (RT-3 follow-up — host_lock.js). Held for the whole run, including
    // through a park, exactly like _leaseKey above: a parked page is a live, uncommitted
    // interaction with the target platform, and letting a sibling run mutate the same platform
    // while this one's fix is pending would be exactly the race this exists to prevent.
    let _hostRelease = null;
    // One queue for every run on this computer (run_slot.js): a run waits here for its turn, then the slot is
    // released together with the host lock, at every place that releases that lock.
    const _takeRunSlot = async () => {
      exec.waitingForSlot = true;
      const slot = await runSlot.acquire(CONXA_DATA_DIR, `${_runId}:${primary.entry.slug}`, {
        isDone: _execCancelled,
        // The phase gives Stop its run id before any step has started, and tells the run screen why it waits.
        onWait: () => { log("info", "run_waiting_for_turn", { run_id: _runId, skill: primary.entry.slug }); _phase("waiting_for_turn"); },
      });
      exec.waitingForSlot = false;
      return slot;
    };
    const _withSlot = (slot, release) => () => { try { release(); } finally { slot.release(); } };
    // EXEC-14: track every tab opened during this run (populated once `_context` is known,
    // below) so closeExtraTabs (tabs.js) can close it alongside `page` on every exit path —
    // success, cancelled, session-expired, and non-parkable failure all need this, not just
    // success, so it's declared here rather than inside the try block, where the catch block
    // below couldn't see it.
    const _openedTabs = new Set();
    // Same reason as _openedTabs above: catch{} is a SIBLING block to try{}, not a nested one,
    // so a const/let declared inside try{} does not exist at all inside catch{} — referencing it
    // there throws "is not defined" (not a TDZ error) on every failure path, not just some.
    // These three are assigned inside the try block below (once _context/runtimeLog/etc. are
    // available) but must be declared out here so every cleanup call site in catch{} — cancelled,
    // session-expired, and the generic non-parkable-failure branch — can actually see them.
    let _attachPageListeners = null;
    let _trackOpenedTab = null;
    // Same reason: the popup-pause branch in catch{} hands the open OK/Cancel box over with the park.
    let _dialogQueue = [];
    const _detachContextListeners = () => {
      if (!_context) return;
      _context.off("page", _attachPageListeners);
      _context.off("page", _trackOpenedTab);
    };
    try {
      if (_park) {
        ({ browser: _browser, context: _context, leaseKey: _leaseKey, hostRelease: _hostRelease } = _park);
        page = _park.page;
        _hostOwned = Boolean(_park.hostOwned);
        // EXEC-41 Stage 2 fix: restore the ORIGINAL run's id from the park, not this resumed
        // call's own freshly-generated _runId — see _hostRunId's declaration comment above for
        // why the two diverge here and nowhere else. _park.runId is set when the park is first
        // created (below, in the review/handover/failed branches) and survives every resume.
        _hostRunId = _park.runId || _runId;
        // The park's own listener closures (bound to the PREVIOUS call's runtimeLog/downloadQueue/
        // _openedTabs) are still attached to this same long-lived context — remove them before
        // this call attaches its own, or both calls' listeners would fire side by side.
        if (_park.attachPageListeners) _context.off("page", _park.attachPageListeners);
        if (_park.trackOpenedTab) _context.off("page", _park.trackOpenedTab);
        log("info", "recovery_park_resumed", { skill: primary.entry.slug, step_index: primary.resumeFrom });
        appendRecoveryEvent({ event: "recovery_park_resumed", slug: primary.entry.slug, step_index: primary.resumeFrom });
        _runTracker.emit("park_resumed", { si: primary.resumeFrom });

        // EXEC-21: a hand-over park released its host lock when it was created (see the
        // handoverPause branch below) so a long human-scale wait doesn't starve every sibling
        // run touching the same platform — see handover.js's header. `_hostRelease` just came
        // back null from that destructure, so re-acquire before resuming execution. The policy
        // gate does NOT re-run here, matching review's resume above: it already passed once, at
        // this run's original admission, and a resumed park continues that same run rather than
        // starting a new one.
        if (_hostRelease == null) {
          const _targetHosts = resolveTargetHosts(_withCallees(resolved), { resolveGroup });
          const _slot = await _takeRunSlot();
          if (!_slot.release) {
            try { await page.close(); } catch (_) {}
            await teardownExecBrowser({ browser: _browser, context: _context, hostOwned: _hostOwned, runId: _hostRunId });
            throw Object.assign(new Error("Execution cancelled while waiting for its turn after hand-over."), { cancelled: true });
          }
          exec.waitingForHost = _targetHosts;
          const _lock = await hostLock.acquireHosts(_targetHosts, { runId: _runId, slug: primary.entry.slug }, {
            isDone: _execCancelled,
            locksDir: path.join(CONXA_DATA_DIR, "locks"),
          });
          exec.waitingForHost = null;
          if (!_lock.release) {
            _slot.release();
            // The park slot is already empty (adopted and cleared above) — discardPark has
            // nothing left to find, so close what we already destructured by hand. A hand-over
            // park is always a visible (watch:true), uncached browser (see the watch-forcing
            // check earlier in this handler), so there is no cache lease to release here.
            try { await page.close(); } catch (_) {}
            await teardownExecBrowser({ browser: _browser, context: _context, hostOwned: _hostOwned, runId: _hostRunId });
            throw Object.assign(new Error("Execution cancelled while re-acquiring a platform lock after hand-over."), {
              cancelled: true,
              hostLockWait: { host: _lock.host, blockerRunId: _lock.blocker && _lock.blocker.runId, blockerSkill: _lock.blocker && _lock.blocker.skill },
            });
          }
          _hostRelease = _withSlot(_slot, _lock.release);
          _phase("host_lock_reacquired");
        }
      } else {
        // Serialize against any sibling run touching the same external platform(s) before doing
        // any browser work at all (RT-3 follow-up) — a run on a different platform never waits.
        // locksDir (PROD-5) extends the same serialization ACROSS engine processes: a scheduled
        // run in the scheduler daemon's engine and this chat-driven run can never double-hit the
        // same platform. Filesystem trouble degrades to in-process-only (fail open — see
        // file_lock.js); unit tests omit locksDir and stay hermetic by design.
        const _targetHosts = resolveTargetHosts(_withCallees(resolved), { resolveGroup });

        // PROD-18 policy gate: refuse before any browser work — before the host lock, before
        // a page is ever opened. Only on a fresh start; a resumed park is continuing a run
        // that already passed this check when it first began, not a new admission. An
        // ordinary, ungoverned workspace (status "absent" — no policy document exists for
        // it) is completely unaffected and pays only the one KV read this already costs.
        const _policyLoad = await policyGate.loadPolicy({
          dataDir: CONXA_DATA_DIR, apiUrl: CONXA_API, workspaceId: primary.entry.workspace_id,
          trackingToken: primary.entry.pack?.tracking?.tracking_token,
          publicKeyB64: hostBridge.manifestPublicKey(),
        });
        let _policyRefusal = null;
        if (_policyLoad.status === "expired") {
          // The one bypass genuinely closed by local enforcement alone: expires_at is inside
          // the signed document, so letting the cache go stale (network blocked, machine
          // offline past the policy's own lifetime) does not silently keep a governed
          // workspace running — see policy_gate.js's module doc.
          _policyRefusal = {
            code: "policy_expired", pv: _policyLoad.doc?.policy_version,
            message: "Refused: this workspace's execution policy has expired and could not be " +
              "refreshed (offline, or the cloud is unreachable). Policy-governed skills stay " +
              "blocked until the policy can be re-verified.",
          };
        } else if (_policyLoad.status === "fresh" || _policyLoad.status === "cache") {
          const _verdict = policyGate.evaluate(_policyLoad.doc, {
            skills: _withCallees(resolved).map((r) => r.entry.slug), hosts: _targetHosts,
          });
          if (!_verdict.allow) {
            _runTracker.emit("policy_block", { code: _verdict.code, pv: _policyLoad.doc.policy_version, enf: Boolean(_policyLoad.doc.enforce) });
            if (_policyLoad.doc.enforce) {
              _policyRefusal = { code: _verdict.code, pv: _policyLoad.doc.policy_version, message: _verdict.message };
            } else {
              // Audit-only rollout: record what WOULD have blocked, then let the run proceed.
              log("warn", "policy_would_block", { run_id: _runId, code: _verdict.code, policy_version: _policyLoad.doc.policy_version });
            }
          }
        }
        // status "absent" — no policy document for this workspace at all. No gate.
        if (_policyRefusal) {
          appendRecoveryEvent({ event: "policy_blocked", run_id: _runId, slug: primary.entry.slug, code: _policyRefusal.code });
          _runTracker.emit("wf_fail", { dur: Date.now() - _wfStartAt, fsi: null, fc: _policyRefusal.code });
          if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
          runRegistry.end(_runId);
          await _tracker.flush();
          _tracker.destroy();
          return err(_policyRefusal.message);
        }

        const _slot = await _takeRunSlot();
        if (!_slot.release) {
          throw Object.assign(new Error("Execution cancelled while waiting for its turn."), { cancelled: true, slotWait: true });
        }
        exec.waitingForHost = _targetHosts;
        const _lock = await hostLock.acquireHosts(_targetHosts, { runId: _runId, slug: primary.entry.slug }, {
          isDone: _execCancelled, // same cancel/deadline check runPlan uses — see host_lock.js
          locksDir: path.join(CONXA_DATA_DIR, "locks"),
        });
        exec.waitingForHost = null;
        if (!_lock.release) {
          _slot.release();
          // _execCancelled() already flipped exec.deadlineExceeded (and logged/emitted it) if
          // that's why we gave up, or exec.cancelRequested was already true — either way this is
          // now indistinguishable, to the catch block below, from a cancellation/deadline hit
          // inside runPlan itself. hostLockWait carries the extra context for the message there.
          throw Object.assign(new Error("Execution cancelled while waiting for a platform lock."), {
            cancelled: true,
            hostLockWait: { host: _lock.host, blockerRunId: _lock.blocker && _lock.blocker.runId, blockerSkill: _lock.blocker && _lock.blocker.skill },
          });
        }
        _hostRelease = _withSlot(_slot, _lock.release);
        _phase("host_lock_acquired");

        const _getBrowser = () => getCachedBrowser(primary.entry.workspace_id, authManager, {
          headless: !watch,
          logFn: log,
          groupId: primary.entry.manifest && primary.entry.manifest.group_id,
          visitedAppIds: _visitedApps(resolved.map((r) => r.entry)),
          bucket: args._bucket,
          runId: _runId,
          // The page height the workflow was recorded at, so a run sees the same page it was built on.
          viewportHeight: primary.entry.manifest?.environment?.viewport?.h,
          locale: primary.entry.manifest?.environment?.locale, // used only without a window (PG-13)
          noPrompt: trigger === "scheduled", // nobody is there to sign in — report it, never open a window
          minimized: trigger === "scheduled", // a real window, but it never takes the person's focus
        });
        let _authResult = await _getBrowser();
        // Studio's test: the sign-in tab is open and unshielded, so wait for the person right here, then carry on.
        if (_authResult.authPending && args._sign_in_here && watch && trigger !== "scheduled"
            && !(Array.isArray(_authResult.apps) ? _authResult.apps : [_authResult]).some((a) => a.reason === "launch_failed")) {
          // Names and sign-in sites ride along so Studio can say plainly which app needs the person (EZ-24).
          _phase("auth_awaiting_here", {
            apps: (Array.isArray(_authResult.apps) ? _authResult.apps : [_authResult]).filter((a) => a && a.name).map((a) => {
              let host = "";
              try { host = new URL(a.loginUrl).hostname; } catch { /* no address: the name alone */ }
              return { name: a.name, host };
            }),
          });
          const _waited = await awaitAuthPending(_authResult, { timeoutMs: SIGN_IN_HERE_MAX_WAIT_MS });
          if (_waited.every((w) => w.outcome === "captured")) {
            _authResult = await _getBrowser();
          } else {
            throw Object.assign(new Error(`Authentication failed or was cancelled. ${describeAuthWait(_waited)}`),
              { session_expired: true, login_url: _authResult.loginUrl, apps: _appRefs(Array.isArray(_authResult.apps) ? _authResult.apps : [_authResult]) });
          }
        }
        _phase("browser_context_ready");
        // AUTH-1: warn (never block) about hosts this skill visits that have no sign-in app. Goes out
        // as a test_phase entry — the only runtime log line Studio's Run Test relays to its test log.
        const _unclaimedHosts = [...new Set(resolved.flatMap((r) => (r.entry.manifest && r.entry.manifest.unclaimed_hosts) || []))];
        if (_unclaimedHosts.length) _phase(`no_signin_configured_for:${_unclaimedHosts.join(",")}`);
        if (_authResult.refused) {
          // Every browser session slot is leased by another run. Nothing ran and nothing was
          // opened — say so plainly; the message deliberately never suggests cancelling those runs.
          throw Object.assign(new Error(_authResult.message), { sessionsBusy: true });
        }
        if (_authResult.expiredApps) {
          // A scheduled run found a login missing/expired: no window was opened (nobody to use it).
          // The message names the app(s) and becomes the run's recorded summary for list_schedules.
          throw Object.assign(new Error(_authResult.message), { session_expired: true, authWindowOpened: false,
            notStarted: !args.resume_from && !args._mid_run_reauth, apps: _authResult.expiredApps.map((name) => ({ name })) });
        }
        if (_authResult.authPending) {
          const _pendingApps = Array.isArray(_authResult.apps) ? _authResult.apps : [_authResult];
          // Detach: sign-in tabs are open, a human is needed, and that can take minutes. Nothing ran
          // yet. Not for a scheduled run (nobody is there), not when the caller opted out with
          // wait_for_auth: false, not when the launch itself failed (that message is already the real
          // answer), and not for a run that already waited once.
          if (trigger !== "scheduled" && args.wait_for_auth !== false && !args._after_auth && !_pendingApps.some((a) => a.reason === "launch_failed")) {
            _hostRelease?.(); // a human sign-in can take minutes — don't hold the platform meanwhile
            _hostRelease = null;
            const d = _detachUntilSignedIn({
              runId: _runId, toolName: name, args, skill: primary.entry.slug,
              workspaceId: primary.entry.workspace_id, auth: _authResult,
            });
            _phase("auth_awaiting_detached");
            // No end event here: the run is not over. It ends when the sign-in lands (the resumed call
            // reports its own wf_ok/wf_fail) or when the wait is stopped or times out (the app records that).
            return {
              content: [{ type: "text", text: d.joined
                ? `${_awaitingAuthMessage(d.names, d.runId, true)} (This is the same request already waiting.)`
                : _awaitingAuthMessage(d.names, d.runId, _pendingApps.every((a) => a.reason === "already_open")) }],
              _meta: { "conxa/awaiting_auth": { run_id: d.runId, apps: d.names } },
            };
          }
          // No valid session — a login window was just opened for the user. Nothing ran yet,
          // so there's no failedAt/page to report; the outer catch below turns this into an
          // actionable "sign in, then re-run" response instead of a raw failure.
          throw Object.assign(new Error(_authResult.message), { session_expired: true, login_url: _authResult.loginUrl,
            apps: _appRefs(_pendingApps), notStarted: !args.resume_from && !args._mid_run_reauth,
            launchFailed: _pendingApps.some((a) => a.reason === "launch_failed") });
        }
        ({ browser: _browser, context: _context, protectedUrl: _protectedUrl, leaseKey: _leaseKey } = _authResult);
        _hostOwned = Boolean(_authResult.hostOwned);
        // A host-owned context has no context.newPage() (Electron doesn't support
        // Target.createTarget — see host_browser.js's header); _authResult.page is
        // the view Execute already created for this run.
        page = _authResult.page || await _context.newPage();
        // Packs compiled after the leading-navigate change (compiler/build.py
        // _insert_start_navigate_step) open with their own `navigate` step to the page they
        // were recorded on, so landing on _protectedUrl (the group app's landing page) first is
        // a wasted page load — and, when the two are different sites, a misleading one. Older
        // packs have no such step and still need this. The auth storage state is already loaded
        // into _context above either way, so the skill's own navigation is authenticated with
        // no re-login.
        if (_protectedUrl && primary.steps[0]?.type !== "navigate") {
          await page.goto(_protectedUrl, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
        }
      }

      const runtimeLog = { consoleErrors: [], pageErrors: [], failedRequests: [] };
      // Isolated per-run workspace, not the OS Downloads folder and not CONXA_DIR (that's the
      // read-only install dir — see the header comment above). sweepOldRuns() clears stale
      // sibling run dirs before this one is created, so cleanup happens on every execution
      // regardless of how the *previous* run ended.
      const _runsBaseDir = path.join(CONXA_DATA_DIR, "runs");
      sweepOldRuns(_runsBaseDir, undefined, _runId);
      const _downloadsDir = path.join(_runsBaseDir, _runId);
      const _downloads = [];
      const _downloadSaves = [];
      const _downloadQueue = [];
      // A resumed popup pause brings the page's own OK/Cancel box it is answering (BUILD-106 (1)): the box is still
      // open on the parked page and its Dialog lives in the previous call's queue.
      _dialogQueue = _park && Array.isArray(_park.dialogQueue) ? _park.dialogQueue.splice(0) : [];

      const _takenNames = new Set();

      // Attach page diagnostic listeners — called on initial page and again after re-auth context rebuild.
      // (declared above, outside the try block, so catch{}'s cleanup calls can see it — see comment there.)
      _attachPageListeners = pageListeners((pg, on) => {
        pageStatus.attach(pg); // EXEC-49: lets a failing step tell the app's own refusal (403, 429, 5xx) from a moved element
        on("console", msg => {
          if (["error", "warning"].includes(msg.type()) && runtimeLog.consoleErrors.length < 50)
            runtimeLog.consoleErrors.push({ type: msg.type(), text: msg.text() });
        });
        on("pageerror",     e  => { if (runtimeLog.pageErrors.length < 20) runtimeLog.pageErrors.push(e.message); });
        on("requestfailed", req => {
          if (runtimeLog.failedRequests.length < 30)
            runtimeLog.failedRequests.push({ url: req.url(), failure: req.failure()?.errorText });
        });
        on("download", (download) => {
          let resolveEntry;
          const entryPromise = new Promise(resolve => { resolveEntry = resolve; });
          _downloadQueue.push(entryPromise);
          // Reserved synchronously, before the async save — see uniqueDownloadName (EXEC-11).
          const fname = uniqueDownloadName(download.suggestedFilename() || `download_${Date.now()}`, _takenNames);
          const savePromise = (async () => {
            fs.mkdirSync(_downloadsDir, { recursive: true });
            const dest = path.join(_downloadsDir, fname);
            // Under Execute the file never reaches Playwright — Execute's own browser saves it
            // (host_browser.js::saveDownload, EXEC-46).
            if (_hostOwned) await hostBrowser.saveDownload({ runId: _hostRunId, download, dest, timeoutMs: DOWNLOAD_WAIT_TIMEOUT_MS });
            else await download.saveAs(dest);
            // A file that landed empty is a failed download, not a finished one.
            if (fs.statSync(dest).size === 0) throw new Error("empty: the downloaded file is 0 bytes");
            _downloads.push(dest);
            // Extraction happens here — at download time, unconditionally — not lazily when
            // some later upload step happens to resolve to a .zip path. Keeps replay symmetric
            // with recording (session.py::_on_download does the same) and lets the compiler's
            // {{downloaded_file_N_dir}} binding point at a folder that's already real by the
            // time any step needs it. See run.js::resolveUploadPaths for the upload-side half.
            const extractedDir = fname.toLowerCase().endsWith(".zip") ? extractZipOnce(dest) : null;
            resolveEntry({ filename: fname, path: dest, extractedDir });
          })().catch((e) => {
            // Keep the reason ("cancelled: ...", "interrupted: ...") — download_observed reports it.
            resolveEntry({ error: String((e && e.message) || e).slice(0, 300) });
          });
          _downloadSaves.push(savePromise);
        });
        // dialog_accept/dialog_dismiss steps (handlers.js) drain this — without a listener here
        // Playwright silently auto-DISMISSES any native alert/confirm/prompt, which is the
        // opposite of what a recorded "accept" step expects.
        on("dialog", (dialog) => { _dialogQueue.push(dialog); });
        // A recorded "File upload" menu click opens the OS picker. Listening here suppresses
        // that native dialog so the run cannot hang in watch mode; the compiled upload step
        // then setInputFiles on the hidden <input type=file>.
        on("filechooser", () => {});
      });

      // Taken over in one go, with nothing awaited between: a page with no dialog listener has its box answered for it.
      if (_park && _park.attachPageListeners) _park.attachPageListeners.release().forEach(_attachPageListeners);
      _attachPageListeners(page);
      // A host panel keeps a transparent shield over the run's page so a stray click or hover is never taken for
      // a step; the panel adds it only when asked (handover.js lifts it for a hand-over and puts it back).
      if (_hostOwned) hostBrowser.setInputOpen({ runId: _hostRunId, open: false });
      // Multi-tab: a download (or console/page error) triggered from a tab other than the
      // initial one used to be invisible entirely — this listener was only ever attached to
      // `page`. Every tab opened during this run (site-opened or Ctrl+T — see tabs.js) now gets
      // the same diagnostics/download capture the initial tab has.
      _context.on("page", _attachPageListeners);
      // Feeds _openedTabs (declared above, outside this try block, so every exit path's
      // closeExtraTabs(_openedTabs, ...) call below can see it). Never fires for `page` itself
      // (created via _context.newPage() before this listener attaches) or for a page from a
      // resumed park (opened in a prior call's closure) — only genuinely new tabs opened by
      // *this* run's steps land here. Named (not inline) so it — and _attachPageListeners — can
      // be removed with _context.off() at teardown; a cached/leased context outlives this one
      // call, and an un-removed listener would keep firing for whichever run leases it next.
      _trackOpenedTab = (pg) => { _openedTabs.add(pg); };
      _context.on("page", _trackOpenedTab);

      // Every non-parking exit path (success, cancelled, session-expired, non-parkable failure)
      // must remove this call's own listeners before returning — a cached/leased context can
      // outlive this call, and both listener functions close over this call's own
      // runtimeLog/_downloadQueue/_openedTabs, which must stop firing once this call is done. The
      // parking path deliberately skips this — it hands the closures to the park object instead
      // (see below), so the NEXT call's resume can remove them at the right time.
      // (_detachContextListeners itself is declared above, outside the try block — see comment there.)

      for (let si = 0; si < resolved.length; si++) {
        const { entry, steps, inputs, resumeFrom, dryRun, isResume, callees } = resolved[si];
        const startAt = si === 0 ? resumeFrom : 0;
        // Only the primary skill's own resume actually resumes a call chain (see startAt above) —
        // a later skill in an execute_sequence always starts fresh at step 0.
        const isResuming = si === 0 && isResume;
        // Backs a compiled bulk-upload step's {{downloaded_files_dir}} placeholder (see
        // conxa_compile/compiler/upload_binding.py's _BindingState) — resolveUploadPaths already
        // expands a folder into every file inside it, so this run's own isolated download folder
        // just works.
        inputs.downloaded_files_dir = _downloadsDir;

        try {
          const result = await runPlan(page, steps, inputs, startAt, entry.slug, {
            // `step`/`intent`/`destructive` ride along so Build Studio's test card can name each step as it
            // starts (RT-9) — extra fields on a diagnostic log line, ignored by every other reader.
            // `info.path` is the chain of indices down to the step ([9, 0] = first step inside step 9's chosen
            // option). Progress is always reported against the plan's own step (path[0]); a step inside it is
            // marked `inner` so a reader that builds one row per plan step never mistakes it for a plan step.
            onStep:        (i, info) => {
              const path = (info && Array.isArray(info.path) && info.path.length) ? info.path : [i];
              const inner = path.length > 1;
              const top = path[0];
              const s = inner ? (info && info.step) : steps[top];
              exec.step = top;
              _phase(`${inner ? "inner" : "step"}_${top}_${s?.type || "?"}_start`, { step: top, path, step_total: steps.length, intent: s?.intent || null, label: s?.label || null, field: fingerprintName(s?.identity_bundle?.fingerprint || {}) || null, destructive: s?.destructive === true, source_step_key: s?.source_step_key || null });
            },
            onPhase:       _phase,
            cancelCheck:   _execCancelled,
            deadlineAt:    exec.deadlineAt,
            scheduled:     trigger === "scheduled",
            tracker:       _runTracker,
            downloadQueue: _downloadQueue,
            dialogQueue: _dialogQueue,
            structuralFingerprint: entry.manifest && entry.manifest.structural_fingerprint,
            environmentFingerprint: entry.manifest && entry.manifest.environment,
            appKnowledge: appKnowledgeFile.load(entry.skillDir),
            savedPicks: pickMemory.load(CONXA_DATA_DIR, entry.workspace_id, entry.slug, _versionOf(entry)),
            // This computer's own answers first, then the ones published with the workflow.
            popupAnswers: [...popupMemory.load(CONXA_DATA_DIR, entry.workspace_id, entry.slug, _versionOf(entry)), ...((entry.manifest || {}).popup_answers || [])],
            stepSkips: [...stepSkipMemory.load(CONXA_DATA_DIR, entry.workspace_id, entry.slug, _versionOf(entry)), ...((entry.manifest || {}).skippable_steps || [])],
            // What a person did by hand on an earlier run, and where to keep what they do on this one.
            learned: learnedSteps.usable([...learnedSteps.load(CONXA_DATA_DIR, entry.workspace_id, entry.slug, _versionOf(entry)), ...((entry.manifest || {}).learned_steps || [])]),
            // Only when the app gave the recorder: a test never passes on something a person did by hand.
            keepLearned: !process.env.CONXA_RECORDER_BRIDGE ? null : (seen) => learnedSteps.savePending(CONXA_DATA_DIR, entry.workspace_id, entry.slug, { ...seen, version: _versionOf(entry) }),
            watch,
            runId: _runId,
            hostOwned: _hostOwned,
            hostRunId: _hostRunId,
            dataDir: CONXA_DATA_DIR,
            dryRun,
            isResume: isResuming,
            context: _context, // EXEC-21: handover needs the browser context to arm its banner
            guard: _guardPause ? { pause: true, released: _guardRelease, skip: _guardSkip } : undefined, // RT-9
            stopBefore: si === 0 ? _stopBefore : undefined,
            resumeLoop: isResuming && _park ? _park.loopCursor : undefined, // a guard pause inside a loop body
            callees, // call_workflow: the workflows this skill calls, already loaded and checked
            // EXEC-49 P5: an unrecorded question popup may be put to the caller (an MCP client with agent
            // recovery on, or Build Studio's test with "let AI answer" on); never to a scheduled run.
            answerPopups: (args.answer_popups === true || _effAgentEnabled) && trigger !== "scheduled",
            // Engine v2 C4: an agent_span needs an agent to answer; a scheduled run has none, so the step fails closed.
            agentSpans: trigger !== "scheduled",
          });
          _totalRecovered += (result && result.recoveredSteps) ? result.recoveredSteps : 0;
          if (result && result.outputs) Object.assign(_outputs, result.outputs);
          if (result && Array.isArray(result.skippedByInput)) _skippedByInput.push(...result.skippedByInput);
          if (result && Array.isArray(result.warnings)) {
            for (const w of result.warnings) if (!_allWarnings.includes(w)) _allWarnings.push(w);
          }
          if (result && result.proof) {
            _proofSteps.push(...result.proof.steps.map((p) => ({ ...p, skill: entry.slug })));
            for (const n of result.proof.notes) if (!_proofNotes.includes(n)) _proofNotes.push(n);
            if (result.proof.items) {
              _proofItems.push(...result.proof.items.map((r) => ({ ...r, skill: entry.slug })));
              _partly = _partly || !!result.proof.partly;
              _nothingProven = _nothingProven || !!result.proof.nothingProven;
            }
          }
          if (result && Array.isArray(result.dryRunSkipped) && result.dryRunSkipped.length) {
            _dryRunSkipped.push(...result.dryRunSkipped.map(s => ({ ...s, slug: entry.slug })));
          }
          // Times the LAST step, which onStep's start-only markers can never do on their own —
          // and localizes where post-loop teardown (below) begins.
          _phase(`steps_complete:${steps.length}`);
        } catch (runErr) {
          // Auth-failure handling: detect a login redirect and fail immediately, naming the
          // app whose session died. For an app with no learned auth definition, authentication
          // stays pre-flight only — no re-auth window opens here; the next execute_skill call's
          // normal pre-flight gate (getGroupAuthContext) re-validates it and opens a window then.
          // An app WITH a learned definition (P0: Application Authentication Recording) instead
          // gets auto-retried right below (see the session_expired handler's hasAuthDefinition
          // branch) — the confidence that let mid-run auto-login be trusted at all is exactly what
          // was missing when this was written pre-flight-only; see captureReAuth's own comment.
          const failedStep = runErr.failedAt ?? null;
          // Multi-tab: check auth on the tab the step actually failed on, not always the
          // initial tab — a login redirect in a second tab would otherwise go undetected.
          const _failedPage = runErr.failedPage || page;
          if (failedStep !== null && (runErr.signInPopup || await isAuthFailure(_failedPage, steps, runErr.failedStep || null))) {
            // The page that actually bounced to a login screen is the right host to resolve
            // the dead app from — for a group pack, entry.manifest.target_url is the START
            // app, which is wrong when a SIBLING app's session is the one that died (see
            // CLAUDE.md group-auth notes / captureReAuth's host-matching fallback chain).
            const loginUrl = _failedPage.url() || entry.manifest?.target_url;
            appendRecoveryEvent({ event: "auth_failure_detected", slug: entry.slug, step_index: failedStep });
            const refreshResult = await captureReAuth(entry.workspace_id, loginUrl, authManager, SESSIONS_DIR, log, {
              groupId: entry.manifest && entry.manifest.group_id,
              // A popup names no app by itself: only the app this very page belongs to may give the login address.
              fallbackUrl: runErr.signInPopup ? null : entry.manifest?.target_url,
              bucket: args._bucket,
            });
            // captureReAuth couldn't tie the failing page to any app this group actually
            // manages a saved session for — the login redirect isn't a tracked session dying
            // (see its comment). Don't dress up an unrelated step failure as a session expiry
            // for a made-up app; fall through to the real error below instead.
            if (refreshResult.unresolved) runErr.authHostNote = refreshResult.note;
            // A sign-in popup of an app whose login address is not known: stop and name the popup, never guess an address.
            if (!refreshResult.unresolved && !(runErr.signInPopup && !(refreshResult.appId && refreshResult.loginUrl))) {
              throw Object.assign(
                new Error(refreshResult.message),
                {
                  session_expired: true,
                  apps: _appRefs([{ id: refreshResult.appId, name: refreshResult.appName }]),
                  login_url: refreshResult.loginUrl || loginUrl,
                  failedAt: Number.isInteger(runErr.planStep) ? runErr.planStep : failedStep,
                  signInPopup: runErr.signInPopup === true,
                  mayHaveActed: runErr.actionMayHaveTakenEffect === true,
                  fromEntry: entry,
                  // No window was opened for this failure (see captureReAuth) — the shared
                  // session_expired handler below must not tell the user "once signed in", since
                  // nothing has prompted them to sign in yet at this point.
                  authWindowOpened: false,
                  // P0: Application Authentication Recording — whether the app that died has a
                  // learned auth definition, which is what lets the session_expired handler
                  // below auto-retry this run instead of only telling the person to call
                  // execute_skill again by hand.
                  hasAuthDefinition: Boolean(refreshResult.hasAuthDefinition),
                  summary: refreshResult.summary,
                }
              );
            }
          }
          runErr.fromEntry = entry;
          // A login wall on a site no group app covers (refreshResult.unresolved above): keep the
          // real step failure, but add where the fix is instead of leaving a bare selector error.
          if (runErr.authHostNote) runErr.message = `${runErr.message} ${runErr.authHostNote}`;
          throw runErr;
        }
      }

      // No session save on success: the context holds every group app's session merged together, and
      // dumping that back would blur per-app boundaries. Each app's own session file is written only
      // by beginInteractiveAuth's sign-in and refreshed by getGroupAuthContext's per-app pre-flight.
      const url  = page.url();
      const shot = process.env.CONXA_CAPTURE_SUCCESS_SCREENSHOT === "1"
        ? await capture(page, { type: "png" })
        : null;
      await Promise.allSettled(_downloadSaves);
      await page.close().catch(() => {});
      await closeExtraTabs(_openedTabs);
      _detachContextListeners();
      if (watch) {
        await teardownExecBrowser({ browser: _browser, context: _context, hostOwned: _hostOwned, runId: _hostRunId });
        _phase("browser_closed");
      }
      releaseCachedBrowser(_leaseKey); // no-op when _leaseKey is null (watch mode, or uncached)
      _hostRelease?.();

      for (const r of resolved) {
        clearRetryBudget(r.entry.slug);
        recoveryStage.clearForSlug(r.entry.slug); // reset Tier 3/4 escalation + digest maps
        appendRecoveryEvent({ event: "run_success", slug: r.entry.slug, steps_executed: r.steps.length });
      }

      // The run's outcome from what its steps proved. A dry run withheld its risky steps, so it claims no more.
      const _outcome = _dryRunSkipped.length ? "done"
        : proofMod.runOutcome({ stopped: _nothingProven && !_partly, partly: _partly, notes: _proofNotes.length });
      _runTracker.emit("wf_ok", {
        dur: Date.now() - _wfStartAt,
        tot: resolved.reduce((n, r) => n + r.steps.length, 0),
        rec: _totalRecovered,
        oc: _outcome,
      });
      // Flush happens once, in `finally`, for every exit path — see there.

      log("info", "execute_success", { run_id: _runId, skill: primary.entry.slug, url });

      const downloadNote = _downloads.length
        ? `\nDownloaded files:\n${_downloads.map(p => `  ${p}`).join("\n")}`
        : "";
      // The work the run proved, not just ran: without it a caller sees only the download and doubts the upload.
      const confirmed = _proofSteps.filter((p) => p.effect_kind && p.verdict === "proven" && (p.rung === "completed" || p.rung === "result_exists"));
      const confirmedNote = confirmed.length
        ? `\nConfirmed:\n${confirmed.map((p) => `  - step ${p.index + 1} (${String(p.effect_kind).replace(/_/g, " ")}): ${p.rung === "result_exists" ? "the result was found in the app" : "the app finished it"}`).join("\n")}`
        : "";
      const warningNote = _allWarnings.length
        ? `\n\nWarning:\n${_allWarnings.map(w => `  ${w}`).join("\n")}`
        : "";
      const dryRunNote = _dryRunSkipped.length
        ? `\n\nDry run: ${_dryRunSkipped.length} committing step(s) skipped (resolved but never acted on):\n` +
          _dryRunSkipped.map(s => `  - ${s.intent || `step ${s.index + 1}`}`).join("\n")
        : "";
      const leadWord = _dryRunSkipped.length ? "Dry run complete." : proofMod.leadWord(_outcome);
      const checkNote = _proofNotes.length && !_dryRunSkipped.length
        ? `\n\nPlease check:\n${_proofNotes.map(n => `  - ${n}`).join("\n")}`
        : "";
      // What the run found, in the text (every client sees it) and as structured content (a caller that
      // wants to act on it). Absent entirely when no step extracted anything, so a run without outputs
      // returns exactly what it always did.
      const outputNames = Object.keys(_outputs);
      // An agent span's answer is an object: written out, not "[object Object]" (WF-13).
      const outputNote = outputNames.length
        ? `\n\nOutputs:\n${outputNames.map(k => `  ${k}: ${_outputs[k] !== null && typeof _outputs[k] === "object" ? JSON.stringify(_outputs[k]) : _outputs[k]}`).join("\n")}`
        : "";
      // A step skipped because the page no longer had it says that, not something about inputs (T-UX-54).
      const _gone = (x) => x.input === "not on the page" || x.input === "record not on the page";
      const _skipList = (rows, why) => rows.map(x => `  - ${x.intent || `step ${x.index + 1}`} (${why(x)})`).join("\n");
      const skippedNote = _skippedByInput.length
        ? (_skippedByInput.some(x => !_gone(x))
          ? `\n\nSkipped because an input was empty or different:\n${_skipList(_skippedByInput.filter(x => !_gone(x)), x => x.input)}` : "")
          + (_skippedByInput.some(_gone) ? `\n\nSkipped, not there this time:\n${_skipList(_skippedByInput.filter(_gone), () => "not on the page")}` : "")
        : "";
      const itemsNote = _proofItems.length ? `\n\n${proofMod.itemsText(_proofItems)}` : "";
      const content = [{ type: "text", text: `${leadWord} URL: ${url}${itemsNote}${confirmedNote}${downloadNote}${outputNote}${skippedNote}${checkNote}${warningNote}${dryRunNote}\n(run_id: ${_runId})` }];
      if (shot) content.push({ type: "image", data: shot.toString("base64"), mimeType: "image/png" });
      // `outcome` first for any caller that reads structure, the leading words above for everyone else.
      return { content, structuredContent: {
        outcome: _outcome,
        steps: _proofSteps.slice(0, 200),
        ...(_proofItems.length ? { items: _proofItems.slice(0, 20) } : {}),
        ...(outputNames.length ? { outputs: { ..._outputs } } : {}),
      } };

    } catch (runErr) {
      _phase(`steps_failed:${mapErrorToCode(runErr)}`);
      // A parked wait is not a failure: a step still working, or a run handed to an agent that asked to go on
      // (a "someone says yes first" step). Logged as a pause, never as an error.
      const parkedWait = !!(runErr.proofPause || runErr.spanPause || runErr.forkPause || runErr.guardPause);
      if (runErr.spanPause) {
        log("info", "execute_paused", { run_id: _runId, skill: primary.entry.slug, reason: "agent_span" });
      } else if (!parkedWait) {
        log("error", "execute_failed", { run_id: _runId, skill: primary.entry.slug, error: runErr.message });
        appendRecoveryEvent({ event: "terminal_failure", run_id: _runId, slug: primary.entry.slug, error: runErr.message });
      }
      if (!parkedWait) _runTracker.emit("wf_fail", {
        dur: Date.now() - _wfStartAt,
        fsi: runErr.failedAt ?? null,
        fc:  runErr.couldntConfirm ? "couldnt_confirm" : mapErrorToCode(runErr),
        ...(runErr.couldntConfirm ? { oc: "couldnt_confirm" } : {}),
        ...(trigger === "scheduled" ? { trig: "sched" } : {}),
      });
      // Do NOT flush/destroy the tracker here — the Tier 3/4 recovery-request and
      // park-created events (below, and inside _buildFailureResponse) haven't been emitted
      // yet. Tearing the tracker down this early silently drops that telemetry. The tracker
      // is flushed once, in `finally`, after every code path in this catch block has had a
      // chance to emit.

      // Aborted runs (runPlan threw { cancelled }) come from two sources, both of which tear down
      // immediately and never park (a parked page is only useful for an agent that is still waiting):
      //   1. Deadline watchdog — we stopped *before* the client's request timeout, so the caller is
      //      still listening. Return an actionable failure naming the stalled step so the agent can
      //      verify inputs or resume with step_overrides, instead of the user seeing a silent hang.
      //   2. Client cancel (cancel_execution, or the client timed out first and sent
      //      notifications/cancelled) — the caller is gone, the SDK drops any response; just clean up.
      if (runErr.cancelled) {
        const wasDeadline = exec.deadlineExceeded;
        const stalledStep = exec.step;
        if (page) await page.close().catch(() => {});
        await closeExtraTabs(_openedTabs);
        _detachContextListeners();
        if (watch) {
          await teardownExecBrowser({ browser: _browser, context: _context, hostOwned: _hostOwned, runId: _hostRunId });
        }
        releaseCachedBrowser(_leaseKey);
        _hostRelease?.();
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
          const resumeHint = _effAgentEnabled && stalledStep !== null && !runErr.hostLockWait
            ? ` If a element moved, inspect the page and call execute_skill again with resume_from: ${stalledStep} and step_overrides.`
            : "";
          return err(
            `Execution stopped after exceeding the ${secs}s time budget${stepLabel}.${hostWaitNote} ` +
            `${runErr.hostLockWait ? "" : "The page never reached the expected state in time — most often the inputs don't match " +
              "what the site returned (e.g. a repository/search term with no results), so the next " +
              "element never appeared. Verify the inputs and retry."}${resumeHint} (run_id: ${_runId})`
          );
        }
        return err(`Execution cancelled.${hostWaitNote} (run_id: ${_runId})`);
      }

      // No free browser session (see browser_session.js): not a failure of the skill, and there is
      // nothing to tear down — no browser was handed out. Just release the platform lock.
      if (runErr.sessionsBusy) {
        _hostRelease?.();
        return err(`${runErr.message} (run_id: ${_runId})`);
      }

      // Session expiry is a distinct condition, not a selector/DOM failure — no screenshot,
      // no recovery payload, just a clear instruction to sign in and re-run. Handled here
      // rather than in _buildFailureResponse because the pre-run auth-pending case (session
      // expired before any step ran) never has a `page` to build a response around.
      const _harmless = (s) => !!s && proofMod.safeToRepeat(s) && s.consequence_unknown !== true
        && !["send", "delete"].includes(proofMod.effectKind(s));
      // With every step inside it. What a called workflow or an agent did is not known here, so it counts as harm.
      const _inside = (s) => [s.body, s.steps, s.options, s.states].filter(Array.isArray).flat().filter(Boolean);
      const _harmlessAll = (s) => _harmless(s) && !["call_workflow", "agent_span"].includes(s.type) && s.role !== "consequential" && _inside(s).every(_harmlessAll);
      // Watched, in the person's own panel, and starting over is not safe (something earlier changed a thing) but
      // nothing earlier was irreversible (spec O-9): keep the page, let the person sign in again on it, then carry
      // on at the step that met the login wall. Same park as a hand-over; only the resume differs.
      const _siFailedPage = runErr.failedPage || page;
      const _siStep = typeof runErr.failedAt === "number" ? primary.steps[runErr.failedAt] : null;
      // A scheduled run is in a real (visible, minimized) window like any other run, so it parks the same way and
      // waits up to the 12-hour cap for a person; only a hidden page cannot be parked.
      // The sign-in page met again at the step the person just signed in for (wrong password, a site that never lets
      // them in) fails the run: waiting again could loop for ever.
      // A list row never parks or starts over for a sign-in: it reports it, so the list stops and names it (MD-13).
      // A step that cannot be undone and may already have been pressed is never done again, by resuming or by restarting.
      // A repeated or conditional step may have done some of its own steps before it stopped.
      const _onceOnly = !!_siStep && (!!runErr.mayHaveActed || _inside(_siStep).length > 0 || _siStep.type === "call_workflow") && !_harmlessAll(_siStep);
      // A sign-in popup: the page goes to the app's own login page, and later back to its address, so only when that
      // address is all the step needs. Once per run, and never with nobody there. Steps before it are not repeated.
      const _popup = runErr.signInPopup === true;
      const _returnTo = _popup && _siFailedPage ? _siFailedPage.url() : null;
      if (runErr.session_expired && runErr.authWindowOpened === false && (_hostOwned || watch) && trigger !== "list"
          && !(args._si_resumed && (_popup || runErr.failedAt === args.resume_from)) && !_onceOnly
          && resolved.length === 1 && _siStep && !_siStep.body && !_siStep.options && !_siStep.steps
          && _siFailedPage === page && !(typeof _siFailedPage.isClosed === "function" && _siFailedPage.isClosed())
          && (_popup || primary.steps.slice(0, runErr.failedAt).every((s) => !!s && s.destructive !== true && s.consequence_unknown !== true
            && !["send", "delete"].includes(proofMod.effectKind(s))))
          && !primary.inputs.__by_hand
          && (!_popup || (trigger !== "scheduled" && addressHoldsTheStep(primary.steps, runErr.failedAt, _siFailedPage, primary.inputs)
            && await _siFailedPage.goto(runErr.login_url, { waitUntil: "domcontentloaded" }).then(() => true, () => false)))) {
        const _appName = (runErr.apps && runErr.apps[0] && (runErr.apps[0].name || runErr.apps[0].id)) || "your";
        const _askStep = { type: "handover", waitFor: "sign_in", message: `${_appName === "your" ? "Your" : _appName + "'s"} sign-in ran out. Sign in on this page and the run carries on by itself (or click Done).` };
        // The person finishing the sign-in is seen without a click on Done: the page has left the sign-in wall for a
        // real page that is not asking for a code.
        const _parkedUrl = _siFailedPage.url();
        const _signedInNow = async () => {
          const u = _siFailedPage.url();
          if (!/^https?:/i.test(u) || u === _parkedUrl) return false;
          if (_popup && (u === runErr.login_url || new URL(u).host !== new URL(_returnTo).host)) return false; // still on the way
          if (await isAuthFailure(_siFailedPage, primary.steps, _siStep)) return false;
          const pause = await evalOn(_siFailedPage, pageScripts.pauseSignProbe, undefined, 1200).catch(() => null);
          return !(pause && pause !== EVAL_TIMED_OUT && loginSignals.looksPaused(pause));
        };
        const armed = await handoverMod.arm(_context, _siFailedPage, _askStep, _runId, { hostOwned: _hostOwned, hostRunId: _hostRunId, autoSignal: _signedInNow });
        if (!_hostOwned) { // our own window, perhaps minimized: bring it forward so the person can see where to sign in
          try {
            const cdp = await _context.newCDPSession(_siFailedPage);
            const { windowId } = await cdp.send("Browser.getWindowForTarget");
            await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
          } catch (_) {}
        }
        const _parkMs = trigger === "scheduled" ? 12 * 60 * 60_000 : HANDOVER_PARK_TTL_MS;
        const _failedAt = runErr.failedAt;
        if (_hostRelease) { try { _hostRelease(); } catch (_) {} }
        const timer = setTimeout(() => { armed.disarm().catch(() => {}); _discardPark(_parkKey, "ttl"); }, _parkMs);
        if (timer.unref) timer.unref();
        _setParkedRecovery(_parkKey, { slug: primary.entry.slug, workspace_id: primary.entry.workspace_id,
          page: _siFailedPage, context: _context, browser: _browser, hostOwned: _hostOwned, runId: _hostRunId, pauseRunId: _runId, watch,
          handoverStepIndex: _failedAt, returnTo: _returnTo, timer, producedInputs: _producedInputs(primary),
          pageFingerprint: await capturePageFingerprint(_siFailedPage),
          leaseKey: _leaseKey, hostRelease: null,
          attachPageListeners: _attachPageListeners, trackOpenedTab: _trackOpenedTab, armed });
        log("info", "sign_in_park_created", { run_id: _runId, skill: primary.entry.slug, step_index: _failedAt });
        _runTracker.emit("park_created", { si: _failedAt, kind: "sign_in" });
        const _resumeAfterSignIn = async (via) => {
          log("info", "sign_in_signalled", { skill: primary.entry.slug, step_index: _failedAt, via });
          // Keep the new sign-in for the next run; a failure to save never stops this run from carrying on.
          try {
            await saveReAuthState(primary.entry.workspace_id, primary.entry.manifest && primary.entry.manifest.group_id,
              runErr.apps && runErr.apps[0] && runErr.apps[0].id, _context, _hostOwned, [_siFailedPage], authManager, log, args._bucket);
          } catch (e) { log("warn", "sign_in_save_failed", { error: e && e.message }); }
          if (!args._sign_in_here && (_getParkedRecovery(_parkKey) || {}).armed !== armed) return; // stopped meanwhile
          return _handleTool("execute_skill", {
            skill: primary.entry.slug, workspace_id: primary.entry.workspace_id, resume_from: _failedAt, _si_resumed: true, answer_popups: args.answer_popups,
            _run_id: _runId, _trigger: trigger, _bucket: args._bucket, inputs: args.inputs, watch: true, dry_run: args.dry_run,
            _pause_before_irreversible: args._pause_before_irreversible, _guard_release: args._guard_release, _guard_skip: args._guard_skip,
            ...(args._sign_in_here ? { _sign_in_here: true, wait_for_auth: args.wait_for_auth } : {}),
          });
        };
        if (args._sign_in_here) {
          // Studio's test is waiting on this call: stay here until the person signs in, then hand back the real result.
          let _waitTimer;
          const via = await Promise.race([armed.signal, new Promise((r) => { _waitTimer = setTimeout(() => r(null), SIGN_IN_HERE_MAX_WAIT_MS); })]);
          clearTimeout(_waitTimer);
          clearTimeout(timer);
          // The resume adopts the park and disarms it itself (see _resumeHandoverStep).
          if (via) {
            runRegistry.end(_runId); // the resume registers the same run again; it must not count twice against the cap
            return await _resumeAfterSignIn(via);
          }
          // Nobody signed in: drop the park and fall through to the plain "sign in, then run again" failure below.
          await armed.disarm().catch(() => {});
          _setParkedRecovery(_parkKey, null);
          runErr.authWindowOpened = true; // not "no window": the person had one, so no silent restart is queued
        } else {
          armed.signal.then(_resumeAfterSignIn).catch((e) => log("error", "sign_in_self_resume_failed", { error: e && e.message }));
          return await handoverMod.buildHandoverRequest(_siFailedPage, _askStep, _failedAt, {
            runId: _runId, httpPort: armed.httpPort, token: armed.token, cmdFile: armed.cmdFile,
          });
        }
      }
      if (runErr.session_expired) {
        if (page) await page.close().catch(() => {});
        await closeExtraTabs(_openedTabs);
        _detachContextListeners();
        if (watch) {
          await teardownExecBrowser({ browser: _browser, context: _context, hostOwned: _hostOwned, runId: _hostRunId });
        }
        releaseCachedBrowser(_leaseKey);
        _hostRelease?.();
        const failedAt = typeof runErr.failedAt === "number" ? runErr.failedAt : null;

        // P0: Application Authentication Recording — a mid-run expiry for an app WITH a learned
        // auth definition is confident enough to auto-retry instead of only telling the person to
        // call execute_skill again by hand (spec §11). Fires a fresh call under the SAME run_id
        // with resume_from set; that call runs the ordinary pre-flight gate above from scratch,
        // which detects the now-known-expired session, opens a login window, and detaches exactly
        // like any other pending sign-in already does — no new detach/registry mechanism needed.
        // Strictly gated: never for the generic detection ladder (hasAuthDefinition — the very
        // confidence gap that made this pre-flight-only in the first place, see captureReAuth's
        // comment), never without agent-enabled resume support, and capped to one retry per
        // original call (_mid_run_reauth) so a pathological repeat expiry can't loop forever.
        // The page was closed above, so the retry cannot resume mid-way: a resumed step would meet a
        // blank tab, and anything an earlier step produced (a downloaded file) is gone. It restarts
        // from the top — only when every earlier step is safe to do twice.
        // A sign-in missing before the first step (notStarted) has no failedAt and nothing to repeat.
        const _restartable = runErr.notStarted || (failedAt !== null && !_onceOnly && Array.isArray(primary.steps)
          && !primary.inputs.__by_hand && primary.steps.slice(0, failedAt).every(_harmlessAll));
        // A person is watching (their own panel, not a scheduled run) and nothing with an effect ran: starting over
        // is the one safe answer (spec O-9), for any app, learned sign-in or not, and it asks no AI.
        if (runErr.authWindowOpened === false && trigger !== "scheduled" && trigger !== "list" && _hostOwned
            && _restartable && !args._mid_run_reauth) {
          const retrySlug = (runErr.fromEntry || primary.entry).slug;
          log("info", "mid_run_reauth_retry", { run_id: _runId, skill: retrySlug, step_index: failedAt });
          setImmediate(() => {
            _handleTool(name, { ...args, _run_id: _runId, resume_from: undefined, step_overrides: undefined, _mid_run_reauth: true }, extra).catch(() => {});
          });
          return {
            content: [{ type: "text", text:
              `${runErr.summary || runErr.message} Opening a sign-in window now — finish signing in and "${retrySlug}" starts again on its own; ` +
              `you do not need to call execute_skill again. Do not use any other browser tool for this task. ` +
              `Check progress with get_execution_status (run_id: ${_runId}).` }],
            _meta: { "conxa/awaiting_auth": { run_id: _runId } },
          };
        }

        // A mid-run failure (authWindowOpened: false — see captureReAuth) never opened a
        // window; runErr.message already tells the caller to call execute_skill again to get
        // prompted. Only add the resume_from mechanics there, not "once signed in" — nobody's
        // been prompted to sign in yet. The pre-flight case (authWindowOpened left undefined —
        // a window WAS just opened before any step ran) keeps the original "once signed in" hint.
        // The run's page is closed, so resume_from would only meet a blank tab: start over instead.
        const resumeHint = runErr.authWindowOpened === false
          ? ` Call authenticate for "${(runErr.fromEntry || primary.entry).slug}" so the user sees the sign-in screen, then call execute_skill again without resume_from` +
            (_restartable ? "." : _onceOnly ? ` — but ask the user first: step ${failedAt + 1} can't be undone and may already have been done, so check the app.` : ` — but ask the user first: earlier steps already ran and may not be safe to repeat.`) +
            ` Do not use any other browser tool for this task.`
          : (_effAgentEnabled && failedAt !== null
              ? ` Once signed in, call execute_skill again for "${(runErr.fromEntry || primary.entry).slug}" with resume_from: ${failedAt}.`
              : ` Once signed in, call execute_skill again to run this skill.`);
        const _expired = { run_id: _runId, step_index: failedAt, apps: runErr.apps || [],
          ...(runErr.notStarted ? { not_started: true } : {}), ...(runErr.launchFailed ? { launch_failed: true } : {}) };
        // A scheduled run that lost its sign-in with nothing yet done: it waits for a person and starts again from the
        // top later (the scheduler reads this wording, scheduler_daemon.js::classifyRunResult). One that had already
        // changed something cannot: a hidden page cannot be signed in on, and a second run could repeat the change.
        if (trigger === "scheduled" && _restartable && runErr.authWindowOpened === false) {
          // Refused before the first step, the message already says who is missing and that nothing ran.
          const waits = runErr.notStarted ? ""
            : " A scheduled run has nobody to sign in, so it waits and starts again from the top once someone signs in on this computer. Nothing was changed.";
          return { ...err(`${runErr.message}${waits} (run_id: ${_runId})`),
            _meta: { "conxa/session_expired": _expired } };
        }
        // `_meta` lets a programmatic caller (Build Studio's test) tell "the saved sign-in expired" from
        // a step failure without parsing prose; the text is unchanged for every other client.
        return { ...err(`${runErr.message}${resumeHint} (run_id: ${_runId})`),
          _meta: { "conxa/session_expired": _expired } };
      }

      // Engine v2 C4: an agent_span reached for the first time. A PLANNED pause, parked like the other pauses
      // above (same park shape, TTL and fingerprint), carrying the span's state (budget used, the element list
      // the agent is answering) so each later call can be checked against it. No recovery state, no retry budget.
      if (runErr.spanPause) {
        const _spanPage = runErr.page || page;
        const timer = setTimeout(() => { _discardPark(_parkKey, "ttl"); }, PARK_TTL_MS);
        if (timer.unref) timer.unref();
        _setParkedRecovery(_parkKey, { slug: primary.entry.slug, workspace_id: primary.entry.workspace_id,
          page: _spanPage, context: _context, browser: _browser, hostOwned: _hostOwned, runId: _hostRunId, pauseRunId: _runId, watch, spanStepIndex: runErr.stepIndex, spanState: runErr.span, timer, producedInputs: _producedInputs(primary),
          pageFingerprint: await capturePageFingerprint(_spanPage),
          leaseKey: _leaseKey, hostRelease: _hostRelease,
          attachPageListeners: _attachPageListeners, trackOpenedTab: _trackOpenedTab });
        await closeExtraTabs(_openedTabs, _spanPage);
        appendRecoveryEvent({ event: "span_park_created", slug: primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: PARK_TTL_MS });
        log("info", "span_park_created", { run_id: _runId, skill: primary.entry.slug, step_index: runErr.stepIndex });
        _runTracker.emit("park_created", { si: runErr.stepIndex, kind: "span" });
        const spanResp = await agentSpanMod.buildSpanRequest(_spanPage, runErr.step, runErr.stepIndex, runErr.span, { inputs: primary.inputs });
        if (spanResp && Array.isArray(spanResp.content)) {
          spanResp.content.push({ type: "text", text: `(run_id: ${_runId})` });
        }
        return spanResp;
      }

      // Proof of Done: the work this step started was still running when the call ran out of time. Park the live page
      // (same shape as the guard pause) and say so honestly: "Submitted", not "Done", and not a failure. Calling
      // execute_skill again with the same resume_from re-checks the step; nothing is repeated.
      if (runErr.proofPause) {
        const _proofPage = runErr.page || page;
        const timer = setTimeout(() => { _discardPark(_parkKey, "ttl"); }, PROOF_PARK_TTL_MS);
        if (timer.unref) timer.unref();
        _setParkedRecovery(_parkKey, { slug: primary.entry.slug, workspace_id: primary.entry.workspace_id,
          page: _proofPage, context: _context, browser: _browser, hostOwned: _hostOwned, runId: _hostRunId, watch,
          proofStepIndex: runErr.stepIndex, proofRecheck: runErr.recheck || null, timer, producedInputs: _producedInputs(primary),
          pageFingerprint: await capturePageFingerprint(_proofPage),
          leaseKey: _leaseKey, hostRelease: _hostRelease,
          attachPageListeners: _attachPageListeners, trackOpenedTab: _trackOpenedTab });
        await closeExtraTabs(_openedTabs, _proofPage);
        appendRecoveryEvent({ event: "proof_park_created", slug: primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: PROOF_PARK_TTL_MS });
        log("info", "proof_park_created", { run_id: _runId, skill: primary.entry.slug, step_index: runErr.stepIndex, still_showing: runErr.evidence || null, open_requests: runErr.openRequests || [] });
        _runTracker.emit("park_created", { si: runErr.stepIndex, kind: "proof" });
        _runTracker.emit("wf_ok", { dur: Date.now() - _wfStartAt, tot: resolved.reduce((n, r) => n + r.steps.length, 0), rec: _totalRecovered, oc: "submitted" });
        const waitIntent = (runErr.step && (runErr.step.intent || runErr.step.type)) || `step ${runErr.stepIndex + 1}`;
        const waitSteps = [..._proofSteps, ...((runErr.proof && runErr.proof.steps) || [])].slice(0, 200);
        return {
          content: [{ type: "text", text:
            `${proofMod.leadWord("submitted")} "${waitIntent}" (step ${runErr.stepIndex + 1}) is still running in the app` +
            `${runErr.evidence ? `: ${runErr.evidence}` : ""}. It has not finished yet, so I can't say it worked. Nothing was repeated. ` +
            `Call execute_skill again for "${primary.entry.slug}" with resume_from: ${runErr.stepIndex} to check on it. (run_id: ${_runId})` }],
          structuredContent: { outcome: "submitted", resume_from: runErr.stepIndex, steps: waitSteps },
          _meta: { "conxa/proof_wait": { run_id: _runId, step_index: runErr.stepIndex } },
        };
      }

      // Outcome fork: the popup needs a person's decision. A PLANNED pause, parked exactly like the
      // agent_span one above (same park shape, TTL and fingerprint), with the valid choices stored on
      // the park so the answer can be checked against what was actually offered. No recovery state,
      // no retry budget -- nothing has been clicked.
      if (runErr.forkPause) {
        const _forkPage = runErr.page || page;
        // The page's own OK/Cancel box (BUILD-106 (1)) stays open across the pause: its Dialog rides on the park and is
        // answered on resume. With no answer in time it is answered Cancel, never OK, and the run ends "couldn't confirm".
        const _nativeBox = !!(runErr.info && runErr.info.native);
        _unansweredNativeBoxes.delete(_parkKey);
        const timer = setTimeout(() => {
          if (!_nativeBox) { _discardPark(_parkKey, "ttl"); return; }
          _unansweredNativeBoxes.set(_parkKey, runErr.stepIndex);
          appendRecoveryEvent({ event: "native_box_unanswered", slug: primary.entry.slug, step_index: runErr.stepIndex, outcome: "couldnt_confirm" });
          dismissNativeQuestions(_dialogQueue).finally(() => _discardPark(_parkKey, "ttl"));
        }, PARK_TTL_MS);
        if (timer.unref) timer.unref();
        _setParkedRecovery(_parkKey, { slug: primary.entry.slug, workspace_id: primary.entry.workspace_id,
          page: _forkPage, context: _context, browser: _browser, hostOwned: _hostOwned, runId: _hostRunId, pauseRunId: _runId, watch, forkStepIndex: runErr.stepIndex, timer, producedInputs: _producedInputs(primary),
          forkChoices: (runErr.info.choices || []).map((c) => c.id), forkInfo: runErr.info, stateBaseline: runErr.stateBaseline || null,
          ...(_nativeBox ? { dialogQueue: _dialogQueue } : {}),
          // A page behind an open OK/Cancel box cannot answer: nothing is read off it (the fork resume never compares it).
          pageFingerprint: _nativeBox ? null : await capturePageFingerprint(_forkPage),
          leaseKey: _leaseKey, hostRelease: _hostRelease,
          attachPageListeners: _attachPageListeners, trackOpenedTab: _trackOpenedTab });
        await closeExtraTabs(_openedTabs, _forkPage);
        appendRecoveryEvent({ event: "fork_park_created", slug: primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: PARK_TTL_MS });
        log("info", "fork_park_created", { run_id: _runId, skill: primary.entry.slug, step_index: runErr.stepIndex });
        _runTracker.emit("park_created", { si: runErr.stepIndex, kind: "fork" });
        const _man = primary.entry.manifest || {};
        const forkResp = await buildForkRequest(_forkPage, runErr.stepIndex, runErr.info, {
          workflow: _man.name || primary.entry.slug,
          goal: _man.description || "",
        });
        if (forkResp && Array.isArray(forkResp.content)) {
          forkResp.content.push({ type: "text", text: `(run_id: ${_runId})` });
        }
        return forkResp;
      }

      // RT-9: the test guard reached a step that can't be undone. Park the live page exactly like
      // the agent_span pause above (same park shape, same TTL, same fingerprint) and tell the caller
      // what it is about to do — no recovery state, no retry budget, nothing sent yet.
      if (runErr.guardPause) {
        const _guardPage = runErr.page || page;
        const timer = setTimeout(() => { _discardPark(_parkKey, "ttl"); }, PARK_TTL_MS);
        if (timer.unref) timer.unref();
        _setParkedRecovery(_parkKey, { slug: primary.entry.slug, workspace_id: primary.entry.workspace_id,
          page: _guardPage, context: _context, browser: _browser, hostOwned: _hostOwned, runId: _hostRunId, pauseRunId: _runId, watch, guardStepIndex: runErr.stepIndex, timer, producedInputs: _producedInputs(primary), loopCursor: runErr.loop || null,
          pageFingerprint: await capturePageFingerprint(_guardPage),
          leaseKey: _leaseKey, hostRelease: _hostRelease,
          attachPageListeners: _attachPageListeners, trackOpenedTab: _trackOpenedTab });
        appendRecoveryEvent({ event: "guard_park_created", slug: primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: PARK_TTL_MS });
        log("info", "guard_park_created", { run_id: _runId, skill: primary.entry.slug, step_index: runErr.stepIndex });
        _runTracker.emit("park_created", { si: runErr.stepIndex, kind: "guard" });
        const guardIntent = (runErr.step && (runErr.step.intent || runErr.step.type)) || `step ${runErr.stepIndex + 1}`;
        if (runErr.stopBefore) {
          return {
            content: [{ type: "text", text: `Stopped before "${guardIntent}" (step ${runErr.stepIndex + 1}), as asked. (run_id: ${_runId})` }],
            _meta: { "conxa/stopped_at": { step_index: runErr.stepIndex, step_intent: guardIntent, run_id: _runId } },
          };
        }
        return {
          content: [{
            type: "text",
            text: `Paused before "${guardIntent}" (step ${runErr.stepIndex + 1}), which can't be undone. ` +
              `${runErr.remaining} step(s) from here on can't be undone. Call execute_skill again with resume_from = ${runErr.stepIndex} and ` +
              `_guard_release = true to run them for real, or stop here. (run_id: ${_runId})`,
          }],
          _meta: { "conxa/guard": { step_index: runErr.stepIndex, step_intent: guardIntent, remaining_irreversible: runErr.remaining, run_id: _runId } },
        };
      }

      // EXEC-21 (hand-over shape): reached this step for the first time (not a resume) and the
      // in-call wait (handover.HANDOVER_INCALL_MS) already expired without the person
      // signalling — see handover.js's header. Park the live page like agent_span above, but
      // with three deliberate differences: the host lock is RELEASED (not held) for the length
      // of the pause, since a human-scale wait would otherwise starve every sibling run
      // touching the same platform (re-acquired above, on resume, gated on hostRelease being
      // null); extra tabs are NOT closed, since the person may be mid-flow in a popup (a
      // 2FA/OAuth window, a document viewer); and the armed banner/file/http signal sources
      // run.js already set up are kept alive on the park — the moment ANY of them fires, this
      // process resumes the run ITSELF, with no further agent call needed, the same way the
      // `skill_` prefix shortcut below calls back into `_handleTool` directly.
      if (runErr.handoverPause) {
        const _handoverPage = runErr.page || page;
        if (_hostRelease) { try { _hostRelease(); } catch (_) {} }
        const timer = setTimeout(() => {
          if (runErr.armed) runErr.armed.disarm().catch(() => {});
          _discardPark(_parkKey, "ttl");
        }, HANDOVER_PARK_TTL_MS);
        if (timer.unref) timer.unref();
        _setParkedRecovery(_parkKey, { slug: primary.entry.slug, workspace_id: primary.entry.workspace_id,
          page: _handoverPage, context: _context, browser: _browser, hostOwned: _hostOwned, runId: _hostRunId, pauseRunId: _runId, watch, handoverStepIndex: runErr.stepIndex, didStep: !!(runErr.step && runErr.step.byHand), timer, producedInputs: _producedInputs(primary),
          pageFingerprint: await capturePageFingerprint(_handoverPage),
          leaseKey: _leaseKey, hostRelease: null,
          attachPageListeners: _attachPageListeners, trackOpenedTab: _trackOpenedTab,
          armed: runErr.armed });
        appendRecoveryEvent({ event: "handover_park_created", slug: primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: HANDOVER_PARK_TTL_MS });
        log("info", "handover_park_created", { run_id: _runId, skill: primary.entry.slug, step_index: runErr.stepIndex });
        _runTracker.emit("park_created", { si: runErr.stepIndex, kind: "handover" });

        if (runErr.armed) {
          // Fire-and-forget: whenever the person signals (possibly minutes or hours from now,
          // long after this call has returned), resume the run through the exact same path an
          // agent's own resume_from call would take (_resumeHandoverStep above) — no separate
          // "internal resume" code path to keep in sync with the external one.
          runErr.armed.signal.then((via) => {
            log("info", "handover_signalled", { skill: primary.entry.slug, step_index: runErr.stepIndex, via });
            _handleTool("execute_skill", {
              skill: primary.entry.slug,
              workspace_id: primary.entry.workspace_id,
              resume_from: runErr.stepIndex,
              // Same run id: the result of this self-run is then readable under the id the caller holds.
              _run_id: _runId,
              // The original call's inputs — dropping these meant a resumed run either failed
              // the required-input check or filled every remaining {{placeholder}} with "".
              inputs: args.inputs,
              // The rest of the run asks as it did before the wait: about a popup, and before a step that can't be undone.
              answer_popups: args.answer_popups,
              _pause_before_irreversible: args._pause_before_irreversible, _guard_release: args._guard_release, _guard_skip: args._guard_skip,
              watch: true,
              dry_run: runErr.dryRun,
            }).catch((e) => log("error", "handover_self_resume_failed", { error: e && e.message }));
          }).catch(() => {});
        }

        const handoverResp = await handoverMod.buildHandoverRequest(_handoverPage, runErr.step, runErr.stepIndex, {
          runId: _runId,
          httpPort: runErr.armed && runErr.armed.httpPort,
          token: runErr.armed && runErr.armed.token,
          cmdFile: runErr.armed && runErr.armed.cmdFile,
        });
        return handoverResp;
      }

      // Multi-tab: use the tab the failing step actually ran on, not always the initial tab —
      // the recovery request (and its DOM fingerprint) must describe the page that failed.
      const _failedPage = runErr.failedPage || page;

      // Wrapped: if assembling the recovery payload itself throws (screenshot/digest/fs error),
      // the platform lock and browser lease must still be released below rather than leaking —
      // this is best-effort evidence-building, not something that should turn into a stuck lock.
      const failResp = _failedPage
        ? await (async () => {
            try {
              return await _buildFailureResponse(_failedPage, runErr, runErr.fromEntry || primary.entry, _runTracker, resolved.length === 1 ? primary.steps : null, exec, primary.inputs);
            } catch (buildErr) {
              log("error", "failure_response_build_failed", { run_id: _runId, error: buildErr && buildErr.message });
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
          steps: [..._proofSteps, ...((runErr.proof && runErr.proof.steps) || [])].slice(0, 200),
        };
      }
      // A repeated step that stopped (or was already half done): say what happened to each item. Stopped with earlier
      // items proven is "Partly done.", still an error result.
      const _failItems = [..._proofItems, ...(runErr.items || [])];
      if (failResp && Array.isArray(failResp.content) && _failItems.length) {
        const partly = _partly || runErr.partlyDone === true;
        failResp.content.unshift({ type: "text", text: `${partly ? `${proofMod.leadWord("partly_done")} ` : ""}${proofMod.itemsText(_failItems)}` });
        failResp.structuredContent = {
          ...(failResp.structuredContent || { steps: _proofSteps.slice(0, 200) }),
          ...(partly ? { outcome: "partly_done" } : {}),
          items: _failItems.slice(0, 20),
        };
      }
      if (failResp && runErr.fault && runErr.faultKind === "page_size") {
        // The test browser was not showing the page at its normal size (a minimized window): the run could not be
        // trusted, which says nothing about the workflow. Studio reads this and leaves the last test result alone.
        failResp._meta = { ...(failResp._meta || {}), "conxa/couldnt_run": { kind: "page_size", run_id: _runId, step_index: runErr.failedAt } };
      }
      if (failResp && runErr.handoverTimedOut) {
        // Nobody finished the hand-over in the time given and it can't be parked: the run could not be judged,
        // which says nothing about the workflow. Studio reads this and leaves the last test result alone.
        failResp._meta = { ...(failResp._meta || {}), "conxa/couldnt_run": { kind: "handover_timeout", run_id: _runId, step_index: runErr.failedAt } };
      }
      // What kind of failure it was, as a code the app can act on (a list stops at once on a website outage).
      if (failResp) {
        failResp._meta = { ...(failResp._meta || {}),
          "conxa/failure": { kind: require("../failure_response").failureKind(runErr), step_index: runErr.failedAt, run_id: _runId } };
      }
      if (failResp && Array.isArray(failResp.content)) {
        // EXEC-36/BUILD-28(a) — same warnings a passing run would have surfaced, so a run that
        // failed BECAUSE of a drift/environment mismatch says so instead of reading like an
        // ordinary selector/timing failure. _allWarnings covers earlier skills in a sequence;
        // runErr.warnings (set by stepFailure) covers this skill's own run up to the failure.
        const _runWarnings = _allWarnings.slice();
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
        const _compEntry = runErr.fromEntry || primary.entry;
        const _compSlug = runErr.actionMayHaveTakenEffect && _compEntry && _compEntry.manifest
          ? String(_compEntry.manifest.compensation_skill || "").trim() : "";
        if (_compSlug) {
          failResp.content.push({ type: "text", text:
            `This may have already taken effect before the failure. A cleanup workflow is available: ` +
            `call execute_skill with skill: "${_compSlug}" to undo it.` });
        }
        failResp.content.push({ type: "text", text: `(run_id: ${_runId})` });
      }

      // Park the live failed page for an agent-mediated (Tier 3/4) resume instead of tearing it
      // down — so the corrected selector lands on the same DOM the recovery request describes.
      // Only for single-run selector/verify failures with agent recovery enabled; auth/cancel
      // and Studio-ceiling failures are terminal and clean up normally.
      // PROD-3: a destructive-halt or entity-binding-miss failure is a deliberate fail-closed
      // stop, not exhausted recovery — never park it for an agent-mediated resume, which is what
      // would let a step_overrides candidate pick a different (possibly wrong) element or row.
      const parkable = _failedPage && _effAgentEnabled && resolved.length === 1
        && typeof runErr.failedAt === "number" && !runErr.session_expired && !runErr.cancelled
        && !runErr.destructiveHalt && !runErr.entityNotFound && !runErr.partlyDone
        && !runErr.forkDecisionNeeded && !runErr.badInput && !runErr.elementDoubt && !runErr.fault && !runErr.agentSpanRefused && !runErr.handoverFailed;
      if (parkable) {
        const timer = setTimeout(() => { _discardPark(_parkKey, "ttl"); }, PARK_TTL_MS);
        if (timer.unref) timer.unref();
        // The lease (if any — see _leaseKey above), the host lock (see _hostRelease above), and
        // this call's own page-listener closures are handed to the park, not released/detached
        // here: the park keeps the browser leased and the target platform locked (RT-3 — a
        // headless park must survive its full TTL, not the idle-cache's 90s; and a sibling run
        // must stay blocked from touching the same platform while this fix is pending) until
        // whichever call resumes or discards this park releases them.
        _setParkedRecovery(_parkKey, { slug: primary.entry.slug, workspace_id: primary.entry.workspace_id,
          page: _failedPage, context: _context, browser: _browser, hostOwned: _hostOwned, runId: _hostRunId, watch, failedAt: runErr.failedAt, timer, producedInputs: _producedInputs(primary),
          pageFingerprint: await capturePageFingerprint(_failedPage),
          leaseKey: _leaseKey, hostRelease: _hostRelease,
          attachPageListeners: _attachPageListeners, trackOpenedTab: _trackOpenedTab });
        // Only the parked page survives — any other tab this run opened (the failure wasn't
        // necessarily on the newest tab) is closed now rather than left to leak.
        await closeExtraTabs(_openedTabs, _failedPage);
        appendRecoveryEvent({ event: "recovery_park_created", slug: primary.entry.slug, step_index: runErr.failedAt, ttl_ms: PARK_TTL_MS });
        log("info", "recovery_park_created", { run_id: _runId, skill: primary.entry.slug, step_index: runErr.failedAt });
        _runTracker.emit("park_created", { si: runErr.failedAt });
      } else {
        if (page) await page.close().catch(() => {});
        if (_failedPage && _failedPage !== page) await _failedPage.close().catch(() => {});
        await closeExtraTabs(_openedTabs);
        _detachContextListeners();
        if (watch) {
          await teardownExecBrowser({ browser: _browser, context: _context, hostOwned: _hostOwned, runId: _hostRunId });
        }
        releaseCachedBrowser(_leaseKey);
        _hostRelease?.();
      }
      return failResp;

    } finally {
      if (_abortSignal) _abortSignal.removeEventListener("abort", _onAbort);
      runRegistry.end(_runId);
      // Single flush point for every exit path (success, deadline, cancel, and the
      // Tier 3/4 recovery-request/park-created path) — guarantees every event emitted
      // above (wf_ok, wf_fail, tier_escalated, park_created, park_resumed, override_applied)
      // is actually sent before the tracker's timer is torn down.
      await _tracker.flush();
      _phase("tracking_flushed");
      _tracker.destroy();
    }
}

module.exports = { execute };
