"use strict";
// Run-plan orchestration: run-wide state and context, the step loop and the run's outcome.

const { detectPreExecDrift } = require("../page/drift");
const { compareEnvironment } = require("../page/env_match");
const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { createTabRegistry } = require("../page/tabs");
const { interpolate } = require("../interpolate");
const { followStartOrigin } = require("../page/start_origin");
const { PAGE_LOAD_TIMEOUT_MS } = require("../run_config");
const { isNonIdempotent, asArray, asObject } = require("../step_utils");
const { clearRetryBudget } = require("../recovery/retry_budget");
const { restoreClipboard } = require("../handlers");
const { stepFailure, failOnUnexpectedAlert, unconfirmedStop } = require("./failures");
const { collectOutputs } = require("./step_info");
const { spanBeforeIrreversible } = require("./agent_span_rules");
const { closeNotebook } = require("./notebook");
const { checkGoal, settlePending, resolveLaterProofs } = require("./prove");
const { typedRecheckKeys } = require("./typed_boxes");
const { dismissNativeQuestions } = require("./native_box");
const { executeOneStep } = require("./step");

// Stop clicks must land now, not after the current step's waits finish: poll the cancel flag while a
// step runs and reject the moment it trips. The abandoned step is left to die when the run's
// browser is torn down; its late rejection is swallowed so it can't surface as an unhandled error.
function raceCancel(stepPromise, cancelCheck) {
  if (!cancelCheck) return stepPromise;
  stepPromise.catch(() => {});
  let timer;
  const cancelled = new Promise((_, reject) => {
    timer = setInterval(() => {
      if (cancelCheck()) reject(Object.assign(new Error("Execution cancelled"), { cancelled: true }));
    }, 100);
  });
  return Promise.race([stepPromise, cancelled]).finally(() => clearInterval(timer));
}

async function runPlan(startPage, steps, inputs, startFrom, slug, { onStep, onPhase, cancelCheck, deadlineAt, scheduled, tracker, downloadQueue, dialogQueue, structuralFingerprint, environmentFingerprint, watch, runId, hostOwned, hostRunId, dataDir, dryRun, isResume, context, guard, stopBefore, resumeLoop, appKnowledge: knowledge, callees, answerPopups, agentSpans, savedPicks, popupAnswers, stepSkips, learned, keepLearned } = {}) {
  // BUILD-26 stage (f): threaded into recoverStep -> cascade.js's dismiss-overlay remedy, which
  // is the one place the runtime captures an unexpected overlay's identity even on a run that
  // ultimately passes. Optional — omitted (e.g. a Studio caller that predates this) simply
  // means no capture happens, same as today.
  const runCtx = (runId && dataDir) ? { runId, dataDir } : null;
  const t = tracker || { emit: () => {} };
  // A fresh run starts with a clean budget. The success path also clears it, but a *failed* run
  // used to leave its attempt counts behind in this long-lived process, so the next FRESH run of
  // the same skill started already exhausted and recovery never engaged (EXEC-12). A resume,
  // though, is exactly the call server/execute/admit.js's checkRetryBudget() gates on — clearing it here too
  // meant that check could never actually exhaust (each resume wiped the count runPlan itself
  // was about to add to), so a resume must NOT clear it.
  if (!isResume) clearRetryBudget(slug);
  // Run-wide state threaded through every step by executeOneStep (below) — including a for_each
  // body step (EXEC-38 reuses this same function), so tab-inheritance/settle continuity works
  // identically inside a loop body as at the top level. Mutated in place, never reassigned.
  const state = {
    // The flat input-variable namespace steps read {{placeholders}} from and some steps
    // (agent_span answers, download_observed) write into — shared and mutated across the whole run,
    // for_each body iterations included, exactly as it always was as a bare closure variable.
    inputs,
    recoveredSteps: 0,
    hasExecutedStep: false,
    prevStepType: null,
    prevPage: null,
    // EXEC-36/BUILD-28(a) — plain-language warnings surfaced to the caller regardless of whether
    // the run ultimately passes or fails (see stepFailure in failures.js and the success-path return
    // below). Populated by the pre-execution drift gate and the environment-mismatch check, both
    // advisory-only: neither ever blocks execution.
    warnings: [],
    // PROD-3-DRYRUN: every destructive step this run resolved-but-skipped, so the caller can
    // name exactly what a dry run withheld.
    dryRunSkipped: [],
    skippedByInput: [],
    // Proof of Done: what each step proved (see proveStep), plain notes for a low-risk step that could
    // not be confirmed, and where the run stopped because a risky one could not be.
    proof: { steps: [], notes: [], stopped: null, later: [], waits: [], pending: null, items: [], partly: false, nothingProven: false },
  };
  // The record values this run acts on (every bound row's identifier): a text check ending in one must not pass on a
  // longer look-alike ("Saved Carol" in "Saved Carol Ann", assertions.js::endsInBoundValue). Each step gets the list.
  // shortcut: top-level steps only; a for_each body's checks still match as before. Upgrade if a loop checks a name.
  const boundValues = [...new Set(asArray(steps).map((s) => asObject(asObject(s).entity_binding).identifier)
    .filter(Boolean).map((id) => interpolate(String(id), inputs).trim()).filter(Boolean))];
  if (boundValues.length) steps = steps.map((s) => (s && typeof s === "object" ? { ...s, _bound_values: boundValues } : s));
  // An address check names the site the recording started on; a run that starts on another site of the app (the person
  // changed the start page) checks the same landing on its own site (start_origin.js).
  steps = followStartOrigin(steps, inputs, interpolate);

  // Multi-tab: each step declares which tab it runs on (step.tab — see tabs.js). The registry
  // binds tab_0 to startPage and starts listening for new pages immediately, before any step
  // runs, so a tab opened by an early step is queued even if a later step is the first to ask
  // for it.
  // hostRunId (not runId — see host_browser.js/server/execute.js's _hostRunId comment) is what a
  // tab_open step's Execute-panel lookup must correlate against: on a resumed hand-over/
  // review park, runId is freshly generated per call (the caller-facing resume identity
  // runCtx above needs), but the browser view Execute is holding was registered under the
  // run's ORIGINAL id. They're the same value for every fresh (non-resumed) run.
  const tabs = createTabRegistry(startPage, { hostOwned, runId: hostRunId ?? runId, resume: isResume });

  // Settle the page before the first step so step 0 doesn't fire against a still-hydrating SPA.
  // Uses the same timeout constant as navigation waits; best-effort (catch swallowed).
  await startPage.waitForLoadState("domcontentloaded", { timeout: PAGE_LOAD_TIMEOUT_MS }).catch(() => {});

  // Pre-execution drift gate (advisory only). On a fresh run, check whether the
  // pack's recorded structural landmarks are still present. If most have vanished
  // the target app was likely redesigned — emit a signal for the fleet dashboard.
  // This NEVER blocks: execution proceeds and per-step recovery still applies.
  // A plan that opens its start page itself (step 1 is navigate) is checked after that step: before it the tab is blank.
  let driftNote = ""; // said only if the run then has trouble: on a run that went smoothly it is just noise (EZ-39)
  async function driftGate(page) {
    if (!(startFrom === 0 && structuralFingerprint && Array.isArray(structuralFingerprint.landmarks) && structuralFingerprint.landmarks.length)) return;
    try {
      let verdict = await detectPreExecDrift(page, structuralFingerprint);
      // A page still loading (a big app opened a moment ago) shows none of its landmarks yet: look again before saying so (EZ-39).
      for (let again = 0; verdict.drift && again < 3; again++) {
        await page.waitForTimeout(1500).catch(() => {});
        verdict = await detectPreExecDrift(page, structuralFingerprint);
      }
      if (verdict.drift) {
        t.emit("drift_detected", {
          total: verdict.total,
          missing: verdict.missing,
          drift_ratio: Number(verdict.driftRatio.toFixed(3)),
          missing_intents: (verdict.missingIntents || []).slice(0, 5),
          url: (() => { try { return page.url(); } catch (_) { return ""; } })(),
        });
        // BUILD-28(a): drift_detected used to be telemetry-only — reached the fleet dashboard
        // and stopped there, never the user running the skill. Route it through the same
        // warnings channel EXEC-36 adds below so it actually reaches execute_skill's response.
        driftNote = `This app may have been redesigned since this workflow was recorded: ` +
          `${verdict.missing} of the ${verdict.total} things this page showed back then are not on it now.`;
        state.warnings.push(driftNote);
      }
    } catch (_) { /* advisory gate never affects execution */ }
  }
  const driftAfterFirst = startFrom === 0 && !!steps[0] && steps[0].type === "navigate";
  if (!driftAfterFirst) await driftGate(startPage);

  // EXEC-36 — pre-execution environment-mismatch check (advisory only, same shape as the drift
  // gate above). Compares the recorded environment against the live browser's; a material
  // difference (language, UTC offset, or a viewport crossing a responsive breakpoint) turns a
  // baffling mid-run failure into an obvious, self-explanatory one instead of reading like
  // ordinary drift/breakage.
  if (startFrom === 0 && environmentFingerprint && Object.keys(environmentFingerprint).length) {
    try {
      const live = await evalOn(startPage, pageScripts.environmentSignature);
      if (live !== EVAL_TIMED_OUT) {
        const mismatches = compareEnvironment(environmentFingerprint, live);
        if (mismatches.length) {
          t.emit("env_mismatch", {
            fields: mismatches.map((m) => m.field),
            locale_rec: environmentFingerprint.locale || "",
            locale_live: live.locale || "",
            vw_rec: (environmentFingerprint.viewport && environmentFingerprint.viewport.w) || null,
            vw_live: (live.viewport && live.viewport.w) || null,
            tz_delta_min: (typeof environmentFingerprint.utc_offset_minutes === "number" && typeof live.utc_offset_minutes === "number")
              ? live.utc_offset_minutes - environmentFingerprint.utc_offset_minutes
              : null,
          });
          for (const m of mismatches) state.warnings.push(m.message);
        }
      }
    } catch (_) { /* advisory gate never affects execution */ }
  }

  // ctx carries everything genuinely constant for the whole run — passed to every
  // executeOneStep call (top-level steps, and — once EXEC-38's for_each executor calls it too —
  // a loop body's steps, reusing the exact same tab-resolution/GATE/VERIFY/recovery machinery
  // rather than the best-effort, no-recovery path other branch primitives use).
  // Completion gate: the last step that acts gets the full wait (it is what the run's "Done" rests on).
  let lastActStep = null;
  for (let k = steps.length - 1; k >= startFrom && !lastActStep; k--) if (isNonIdempotent(steps[k])) lastActStep = steps[k];

  const ctx = {
    lastActStep,
    executeOneStep, // nested steps call it through ctx: importing run/step.js from them would be a cycle
    steps, // the plan's own steps: a value_equals check finds the earlier field it re-reads here
    lastStep: steps[steps.length - 1] || null, // a popup left open by this step has no next step to answer it
    deadlineAt: deadlineAt || null, // the run's own time limit: the completion wait stops short of it
    scheduled: scheduled === true,  // nobody can be asked: "couldn't confirm" on any step ends the run
    onStep, onPhase, cancelCheck, tracker: t, downloadQueue, dialogQueue,
    tabs, watch, dryRun, slug, runCtx, context, // context: EXEC-21 handover needs it to arm its banner
    guard, // RT-9: Studio-only pause before the first step that can't be undone (see executeOneStep)
    stopBefore, // Studio-only: park just before this step (segment re-recording)
    resumeLoop: resumeLoop || null, // a guard pause inside a for_each body: {stepIndex, rowId, bodyIndex, perRow}
    appKnowledge: knowledge || null, // advisory popup knowledge for an unrecognised dialog (app_knowledge.js)
    callees: callees || null, // call_workflow: the workflows this one calls, loaded and checked at run start
    callStack: [slug],
    savedPicks: savedPicks || null, // pick_memory.js: options a person chose on earlier runs
    popupAnswers: popupAnswers || null, // popup_memory.js: how a person answered popups nobody recorded
    learned: learned || null, // learned_steps.js: what a person did by hand on an earlier run
    keepLearned: keepLearned || null,
    stepSkips: stepSkips || null, // step_skip_memory.js: steps a person said to skip when they are not on the page
    answerPopups: answerPopups === true, // EXEC-49: an MCP client may be asked about an unrecorded question popup
    // BUILD-110 (1): the boxes a later send re-reads.
    typedRechecks: typedRecheckKeys([steps, Object.values(asObject(callees)).map((c) => c && c.steps)]),
    agentSpans: agentSpans !== false,   // Engine v2 C4: false (a scheduled run) = an agent_span step fails closed
    hostOwned: hostOwned === true, hostRunId: hostRunId ?? runId, // page_geometry.js: who to ask to repair the page size
  };

  // A step that can't be undone never runs straight after a free agent span (TRD 12.7): the editor and the build
  // refuse that order; a package saved before them is refused here, before any step runs.
  const unsafe = spanBeforeIrreversible(steps);
  if (unsafe >= 0) {
    t.emit("step_fail", { si: unsafe + 1, fc: "agent_span_before_irreversible" });
    throw stepFailure(steps[unsafe + 1], unsafe + 1, Object.assign(new Error(
      "This step can't be undone and comes straight after a part the AI agent does on its own, so the run was stopped before anything ran. " +
      "Put a normal step between them in the Build Studio and publish again."
    ), { agentSpanRefused: "agent_span_before_irreversible" }), null, state.warnings);
  }

  let endedAt = null;
  let pausedOnBox = false;
  let paused = false;
  const ran = new Set(); // source_step_key of every step that executed and passed (feeds resolveLaterProofs)
  const stepPages = []; // the tab each top-level step ended on, for the goal check
  try {
    for (let i = startFrom; i < steps.length; i++) {
      try {
        await raceCancel(executeOneStep(ctx, state, steps, i), ctx.cancelCheck);
        if (i === 0 && driftAfterFirst) await driftGate(state.prevPage || startPage);
        const skipped = [...state.dryRunSkipped, ...state.skippedByInput].some((s) => s.index === i);
        if (steps[i] && steps[i].source_step_key && !skipped) ran.add(steps[i].source_step_key);
        settlePending(ctx, state, ran);
        stepPages[i] = state.prevPage;
      } catch (e) {
        // A popup option marked "end" finished the run on purpose: not a failure, and nothing after runs.
        if (e && e.runEnded) {
          endedAt = e.stepIndex;
          state.warnings.push(`The run finished at step ${e.stepIndex + 1}: the answer chosen for the popup ends this workflow.`);
          break;
        }
        throw e;
      }
    }
    // The plan ended before the proving step ran (skipped, or a popup answer ended the workflow).
    if (state.proof.pending) {
      const p = state.proof.pending;
      state.proof.pending = null;
      throw unconfirmedStop(ctx, state, p.step, p.index, p.preShot);
    }
  } catch (e) {
    // Any stop or pause while a step still waits to be proven ends on that step: a pause would lose the wait, and the
    // resumed call would call the run done. Cancelling stays a cancel.
    const p = state.proof.pending;
    if (p && !(e && e.cancelled)) {
      state.proof.pending = null;
      throw unconfirmedStop(ctx, state, p.step, p.index, p.preShot, ` Then the run stopped: ${String((e && (e.rawMessage || e.message)) || "").slice(0, 300)}`);
    }
    // A failure after (or inside) a half-finished list still says what happened to each item.
    if (e && typeof e === "object" && state.proof.items.length) e.items = state.proof.items.slice();
    pausedOnBox = !!(e && e.forkPause && e.info && e.info.native);
    paused = !!(e && (e.forkPause || e.guardPause || e.handoverPause || e.spanPause || e.proofPause));
    throw e;
  } finally {
    closeNotebook(ctx); // however the plan ends, no listener outlives it
    // An OK/Cancel box nobody answered is pressed Cancel before the run ends, never left open: a host panel's view
    // outlives the run, and OK pressed there later would still act (BUILD-117 (4)). Only the pause asking about it keeps it.
    if (!pausedOnBox) await dismissNativeQuestions(dialogQueue);
    // What the person had copied goes back when the run is over; a pause is not the end, a page may still paste.
    if (!paused && state.clipboardKept !== undefined) await restoreClipboard(state, state.prevPage || startPage);
  }
  // The run is not over while an alert nobody answered is still up: the app spoke after the last step.
  if (endedAt === null && steps.length) failOnUnexpectedAlert(ctx, state, steps[steps.length - 1], steps.length - 1, null, null);
  resolveLaterProofs(state, ran);
  // Not after a dry run (nothing committed) or a popup answer that ended the workflow early.
  if (endedAt === null && !ctx.dryRun) await checkGoal(ctx, state, steps, stepPages, state.prevPage || startPage);
  if (driftNote && state.recoveredSteps === 0) state.warnings = state.warnings.filter((w) => w !== driftNote);

  return {
    recoveredSteps: state.recoveredSteps, warnings: state.warnings, dryRunSkipped: state.dryRunSkipped,
    skippedByInput: state.skippedByInput, outputs: collectOutputs(steps, state.inputs),
    proof: {
      steps: state.proof.steps, notes: state.proof.notes,
      ...(state.proof.items.length ? { items: state.proof.items, partly: state.proof.partly, nothingProven: state.proof.nothingProven } : {}),
    },
    ...(endedAt !== null ? { endedAt } : {}),
  };
}

module.exports = {
  runPlan,
};
