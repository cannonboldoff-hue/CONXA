"use strict";
// One step of a plan: tab, gates, action, recovery and proof.

const { mapErrorToCode } = require("../tracker");
const { classifyException, remedyFor, buildRepairEvent } = require("../recovery");
const pageScripts = require("../page_scripts");
const { evalOn } = require("../page_eval");
const { resolveStepPage, stepInheritsPage, tabsNow, ignoreOpenTabs } = require("../tabs");
const { appendRecoveryEvent, enterStepScope } = require("../recovery_log");
const { interpolate } = require("../interpolate");
const fork = require("../fork");
const pickMemory = require("../pick_memory");
const pageStatus = require("../page_status");
const { classifyFault, faultMessage } = require("../fault_classify");
const {
  PAGE_LOAD_TIMEOUT_MS,
  SETTLE_RETRY_ENABLED,
  SETTLE_BUDGET_MS,
  RECHECK_CAP_MS,
  SETTLE_POLL_MS,
  COMPLETION_GATE_ENABLED,
} = require("../run_config");
const { waitForSettle } = require("../settle");
const { captureCompletionBaseline } = require("../completion");
const proof = require("../proof");
const { wantedValue, readBlocks, hasTypedWords } = require("../result_probes");
const { isNonIdempotent, asArray, asObject } = require("../step_utils");
const { captureEarlyDomSnapshot, resolveStep, askedName } = require("../resolution");
const {
  capturePreStepSignature,
  provesLanded,
  verifyStep,
  needsStateChangedBaseline,
  watchedTexts,
  watchedAbsents,
  countTextAcross,
} = require("../assertions");
const { baseSelector } = require("../locators");
const { executeStep, answerDialog, recordedDialogType, promptAnswer } = require("../handlers");
const { recoverStep, createActionGuard, maybeCapturePreStep } = require("../cascade");
const { checkGeometry } = require("../page_geometry");
const { HUMAN_CHECK_MESSAGE, humanCheckBlocking, robotCheckShowing } = require("../human_check");
const handover = require("../handover");
const agentSpan = require("../agent_span");
const {
  PAGE_SIZE_MESSAGE,
  PAGE_HIDDEN_MESSAGE,
  stepFailure,
  POPUP_OWNERS,
  failOnUnexpectedAlert,
  unconfirmedStop,
} = require("./failures");
const {
  uploadFileName,
  identityNeedle,
  openedTabOf,
  fileStepAfter,
  laterCheckOf,
  runIfDecision,
  flattenAnswer,
  markPick,
  takePickNote,
} = require("./step_info");
const { MAX_AGENT_SPANS_PER_RUN, isConfirmOnlySpan } = require("./agent_span_rules");
const { isAuthFailure, signInPopup } = require("./sign_in");
const { waitForPageLoad, waitForPageToAnswer, safePageUrl, emitAppObs } = require("./page_watch");
const { probeFaults, detectFault } = require("./faults");
const { noteBackground, openNotebook, noteSentData, closeNotebook } = require("./notebook");
const { confirmCompleted } = require("./completion_gate");
const { emitVerifyResult, proveStep } = require("./prove");
const { noteTypedBox, checkTypedBoxes } = require("./typed_boxes");
const { mayAskAboutBox, setBoxShim, askAboutNativeQuestion } = require("./native_box");
const { askWhichOption, askWhichElement, elementChangedMessage, waitForPerson } = require("./ask_person");
const { skipMissingStep, missingStepSkipped, maySkipChanged } = require("./skip_missing");
const { askAboutBlockingPopup, closeLate, popupHandedOver, applySavedPopup } = require("./popups");
const { stepDoneByHand } = require("./by_hand");
const { answerBlockingPopup } = require("./popup_answer");
const { handleLateFork, runForkStep } = require("./fork_step");
const { runCallWorkflowStep, runForEachStep, runVariantBranchStep } = require("./nested_steps");

// Executes ONE step against the given `steps` array at index `i`, mutating `state` in place
// (recoveredSteps/hasExecutedStep/prevStepType/prevPage/warnings/dryRunSkipped) and throwing on
// an unrecoverable failure — exactly the per-iteration body the top-level step loop used to
// inline. Extracted so EXEC-38's `for_each` can run its body steps through the SAME machinery
// (tab resolution, dry-run skip, GATE/VERIFY, settle-retry, the full recovery cascade,
// cancellation) instead of the best-effort, no-recovery `runBranchBody` other branch primitives
// use — a loop body doing real work needs the real thing.
//
// `steps`/`i` are explicit parameters (not closed over from an outer `steps`) because a
// for_each body is a DIFFERENT array from the top-level plan; `ctx` carries everything that is
// genuinely constant for the whole run (tabs, watch, dryRun, slug, runCtx, the queues, and the
// tracker/cancelCheck/onStep/onPhase callbacks server.js supplied to runPlan).
// The one entry for running a step (top level, loop body, fork option, branch body, called workflow).
// It owns two facts every caller used to have to remember:
//  - WHERE the step is: state.stepPath is the chain of indices from the plan's own list down to this step
//    ([9, 0] = the first step inside step 9's chosen option), so progress and failures can name the
//    top-level step they belong to instead of a body-local number that collides with one.
//  - WHICH PAGE it ran on: any error leaving the step carries that page (`failedPage`), so evidence,
//    sign-in checks and recovery describe the tab that failed, not whichever tab the run started on.
async function executeOneStep(ctx, state, steps, i) {
  const frame = { page: null };
  if (!state.stepPath) state.stepPath = [];
  state.stepPath.push(i);
  if (!state.irreversibleAfter) state.irreversibleAfter = [];
  state.irreversibleAfter.push(steps.slice(i + 1).some((s) => s && s.destructive === true));
  const startedAt = Date.now();
  // Every local log line written while this step runs carries who it belongs to (recovery_log.js).
  const stepNow = steps[i] || {};
  enterStepScope({
    run_id: (ctx.runCtx && ctx.runCtx.runId) || undefined,
    slug: ctx.slug,
    step_index: i,
    ...(stepNow.source_step_key ? { step_key: stepNow.source_step_key } : {}),
  });
  let decision = { outcome: "ok" };
  const sentBefore = ctx.sentDataCount || 0;
  try {
    return await runStepFrame(ctx, state, steps, i, frame);
  } catch (e) {
    decision = { outcome: e && e.guardPause ? "paused" : "failed", reason: e && (e.faultKind || (e.guardPause ? "guard" : e.failureKind)) || undefined };
    if (e && typeof e === "object" && !e.failedPage && frame.page && !(typeof frame.page.isClosed === "function" && frame.page.isClosed())) {
      e.failedPage = frame.page;
    }
    // `failedAt` is the place in the list the step sits in, a loop's own list too; this is the step of the whole plan.
    if (e && typeof e === "object" && e.planStep === undefined) e.planStep = state.stepPath[0];
    throw e;
  } finally {
    if (steps[i] && typeof steps[i] === "object") { delete steps[i]._picked_label; delete steps[i]._pick_answer; delete steps[i]._saved_pick; delete steps[i]._element_answer; delete steps[i]._saved_element; delete steps[i]._doubt; }
    takePickNote(state, asObject(steps[i]), i); // here, so a pick made on a retry or a recovery is said too
    state.stepPath.pop();
    state.irreversibleAfter.pop();
    // The run's own account of the step in one line (RT-17b): how it ended, how long it took, and which tab it ran on
    // (address without query or fragment, so no value from the page is written down). `sent_data`: the step (or a step
    // inside it) sent data to the app, so a run that fails later can say what it already changed (BUILD-100).
    try {
      let tab;
      try { tab = frame.page ? String(frame.page.url()).split(/[?#]/)[0] : undefined; } catch (_) { tab = undefined; }
      noteSentData(ctx, ctx.notebook);
      const sent = (ctx.sentDataCount || 0) > sentBefore ? { sent_data: true } : {};
      appendRecoveryEvent({ event: "step_decision", step_index: i, type: stepNow.type, duration_ms: Date.now() - startedAt, tab, path: state.stepPath.length ? state.stepPath.slice() : undefined, ...decision, ...sent });
    } catch (_) {}
    // How long the whole step took (resolve, act, completion gate, proof). With the "completion" event's own
    // `waited`, it shows where a slow step spent its time (EXEC-61). Nested steps report their own.
    try { ctx.tracker.emit("step_ms", { si: i, ms: Date.now() - startedAt }); } catch (_) {}
  }
}

async function runStepFrame(ctx, state, steps, i, frame) {
  if (ctx.cancelCheck && ctx.cancelCheck()) {
    throw Object.assign(new Error("Execution cancelled"), { cancelled: true });
  }

  const step = steps[i];
  const stepStartedAt = Date.now(); // a refusal the page reported before this is not this step's fault
  // run_if: a step that runs only when an input says so ("skip this field when it's empty"). It reads
  // the run's inputs and nothing else -- never the page -- so whether a step ran is decided by what the
  // caller supplied, and is reported rather than silent.
  const gate = runIfDecision(step, state.inputs);
  if (gate && gate.skip) {
    state.skippedByInput.push({ index: i, intent: step.intent || "", input: gate.input });
    if (ctx.onPhase) ctx.onPhase(`step_${i}_skipped_by_input`, { step: i, input: gate.input });
    return;
  }
  if (ctx.onStep) ctx.onStep(i, { path: state.stepPath.slice(), step });
  markPick(steps, i, state);
  // The person said which of the tied options they meant: the pick is made again with exactly that label.
  const skipKey = `__skip_choice_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, skipKey)) {
    const said = String(state.inputs[skipKey]);
    delete state.inputs[skipKey];
    if (said === fork.STOP_CHOICE) {
      ctx.tracker.emit("fork_decided", { si: i, st: "skip", mode: "stop", src: "human" });
      ctx.tracker.emit("step_fail", { si: i, fc: "fork_stopped_by_user" });
      throw stepFailure(step, i, Object.assign(new Error("Stopped at the question, as you chose."), { forkDecisionNeeded: true }), null, state.warnings);
    }
    ctx.tracker.emit("fork_decided", { si: i, st: "skip", mode: "run", src: "human" });
    skipMissingStep(ctx, state, step, i);
    return;
  }
  const pickKey = `__pick_choice_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, pickKey)) {
    const said = String(state.inputs[pickKey]);
    delete state.inputs[pickKey];
    if (said === fork.STOP_CHOICE) {
      ctx.tracker.emit("fork_decided", { si: i, st: "pick", mode: "stop", src: "human" });
      ctx.tracker.emit("step_fail", { si: i, fc: "fork_stopped_by_user" });
      throw stepFailure(step, i, Object.assign(new Error("Stopped at the question, as you chose."), { forkDecisionNeeded: true }), null, state.warnings);
    }
    ctx.tracker.emit("fork_decided", { si: i, st: "pick", opt: "label", mode: "run", src: "human" });
    step._pick_answer = said;
  } else if (ctx.savedPicks && step.handler_hints && step.handler_hints.choice && typeof step.value === "string") {
    // The person chose between these options on an earlier run: that label is tried first (handlers.js checks it is still offered).
    step._saved_pick = pickMemory.recall(ctx.savedPicks, step.source_step_key || String(i), interpolate(step.value, state.inputs));
  }
  // A pre-filled dropdown's list can show the wanted row twice; the rows are only known once it is open (EZ-93).
  if (ctx.savedPicks) step._saved_rows = (rows, value) => {
    const stepKey = step.source_step_key || String(i);
    const any = pickMemory.keyOf(stepKey, `${value} rows x`).slice(0, -1); // built like the full key, so it is its start
    return { exact: pickMemory.recall(ctx.savedPicks, stepKey, rows),
      any: Object.entries(ctx.savedPicks).filter(([k]) => k.startsWith(any)).map(([, row]) => row) };
  };
  // The same for an element whose name changed (the question is asked at the step; the answer is kept under "@element").
  const elementKey = `__element_choice_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, elementKey)) {
    const said = String(state.inputs[elementKey]);
    delete state.inputs[elementKey];
    if (said === fork.STOP_CHOICE) {
      ctx.tracker.emit("fork_decided", { si: i, st: "element", mode: "stop", src: "human" });
      ctx.tracker.emit("step_fail", { si: i, fc: "fork_stopped_by_user" });
      throw stepFailure(step, i, Object.assign(new Error("Stopped at the question, as you chose."), { forkDecisionNeeded: true }), null, state.warnings);
    }
    ctx.tracker.emit("fork_decided", { si: i, st: "element", mode: "run", src: "human" });
    if (said === fork.SKIP_CHOICE) return skipMissingStep(ctx, state, step, i, "you chose to skip it, because its button has another name now");
    step._element_answer = said;
  } else if (ctx.savedPicks && step.identity_bundle) {
    step._saved_element = pickMemory.recall(ctx.savedPicks, `${step.source_step_key || String(i)}@element`,
      askedName(step, state.inputs));
  }
  // An alert the previous step left behind, which this step does not answer: the app spoke between steps.
  failOnUnexpectedAlert(ctx, state, step, i, step, null);

  // EXEC-49 P5 (G8): the agent looked at the page and said this is not a moved element. Honour it by
  // ending the run with its reason: a verdict can only make a run stop sooner, never act further.
  if (step._agent_verdict) {
    const v = step._agent_verdict;
    const why = v.why ? `: ${v.why}` : "";
    appendRecoveryEvent({ event: "agent_verdict", slug: ctx.slug, step_index: i, kind: v.kind });
    ctx.tracker.emit("step_fail", { si: i, fc: `agent_verdict_${v.kind}` });
    const cause = v.kind === "decision"
      ? Object.assign(new Error(`The assistant stopped the run at a decision nobody authorised${why}`), { forkDecisionNeeded: true })
      : Object.assign(new Error(`The assistant stopped the run: the app reported a problem${why}`), { fault: true, faultKind: v.kind });
    throw stepFailure(step, i, cause, null, state.warnings);
  }

  // Resolve which live page this step runs on. Never falls back to the previous step's page
  // on a miss (see resolveStepPage) — a same-looking element on the wrong tab is worse than
  // a clean failure here. Exception: a tab_open/tab_switch/popup marker that carries no `tab`
  // block names no tab at all (a recorder mis-stamp, e.g. a popup event attributed to the
  // page that was active when the event drained rather than the page that fired it) — treating
  // that as "go to tab_0" bounces execution back to wherever it started. Since these steps are
  // no-ops (see NOOP marker handlers below) and every real step still resolves its own tab
  // independently, simply staying on the current page is always safe here.
  let page;
  if (state.hasExecutedStep && state.prevPage && stepInheritsPage(step)) {
    page = state.prevPage;
  } else {
    try {
      // prevPage gates tabs.js's settle-on-page-switch: a step that moves execution to a
      // different page (including back to the initial page) gets a load wait and, under
      // watch mode, a bringToFront — without it the return leg of A→B→A replays invisibly
      // against a background tab.
      page = await resolveStepPage(ctx.tabs, step, { watch: ctx.watch, loadTimeoutMs: PAGE_LOAD_TIMEOUT_MS, prevPage: state.prevPage, onPhase: ctx.onPhase });
    } catch (tabErr) {
      ctx.tracker.emit("step_fail", { si: i, fc: "tab_not_found" });
      throw stepFailure(step, i, tabErr, null, state.warnings);
    }
  }

  frame.page = page;
  // A frame or tab marker in between is not a step on the page: the page opened before it is still the one loading.
  if (!/^(frame_enter|frame_exit|tab_open|tab_switch|popup)$/.test(state.prevStepType)) {
    state.openedPage = /^(navigate|browser_back|browser_forward)$/.test(state.prevStepType);
  }
  step._after_navigate = !!state.openedPage;
  if (state.hasExecutedStep && page === state.prevPage) await waitForPageLoad(page, state.prevStepType);

  // RT-9 — Studio-only test guard. A caller that passes `_pause_before_irreversible` asks the run to
  // stop, parked on the live page, BEFORE the first step the compiler marked `destructive` (send,
  // submit, pay, delete, publish). It resumes only when the caller says so (`_guard_release`), which
  // releases every later destructive step in the run at once. Like agent_span it is a planned pause,
  // not a failure and not recovery: it never touches recovery_stage.js or retry_budget.js, and with
  // no `guard` on ctx (every customer run, every MCP caller) this block is inert. A dry run already
  // withholds destructive steps, so the guard has nothing to do there.
  // A step the person already answered "just go ahead" for (`guard.skip`, by source_step_key) is not paused before.
  if (ctx.guard && ctx.guard.pause && !ctx.guard.released && !ctx.dryRun && step.destructive === true
      && step.run_without_asking !== true // the author answered "No, just go ahead" for this step (in the pack)
      && !(Array.isArray(ctx.guard.skip) && step.source_step_key && ctx.guard.skip.includes(step.source_step_key))) {
    if (state.loopDepth === 1 && !state.forkDepth && state.loopCursor) {
      // Inside a for_each body the pause carries the loop's row cursor, so the resume continues AT
      // this row and step instead of restarting the loop. `stepIndex` is the loop's own index: that is
      // what the caller resumes from.
      const remaining = steps.slice(i).filter((s) => s && s.destructive === true).length;
      throw Object.assign(new Error("guard_pause"), {
        guardPause: true, stepIndex: state.loopCursor.stepIndex, step, page, remaining,
        loop: { ...state.loopCursor, bodyIndex: i },
      });
    }
    if (state.loopDepth > 0 || state.forkDepth > 0) {
      // A nested loop or an outcome-fork option has no single row cursor to resume from, so fail
      // closed rather than run an irreversible step unguarded (the fork checks its chosen option
      // BEFORE running it, so reaching here means a destructive step nested deeper than it looked).
      ctx.tracker.emit("step_fail", { si: i, fc: "guard_inside_loop" });
      throw stepFailure(step, i, new Error(
        "Test stopped before a repeated or conditional step that can't be undone: the guard can't pause inside a loop or a popup choice. " +
        "Turn the guard off to run it, or test it somewhere safe."
      ), null, state.warnings);
    }
    const remaining = steps.slice(i).filter((s) => s && s.destructive === true).length;
    throw Object.assign(new Error("guard_pause"), { guardPause: true, stepIndex: i, step, page, remaining });
  }

  // Studio-only: stop, parked on the live page, BEFORE a named step. Used to replay a workflow up to
  // step N-1 and hand the page to the recorder for re-recording from N (a segment). Same park as the
  // guard above, same rule about loops and popup choices (no row cursor to resume from).
  if (ctx.stopBefore !== undefined && ctx.stopBefore === i && !ctx.dryRun) {
    if (state.loopDepth > 0 || state.forkDepth > 0) {
      ctx.tracker.emit("step_fail", { si: i, fc: "guard_inside_loop" });
      throw stepFailure(step, i, new Error("Can't stop inside a repeated or conditional step: pick the step that starts the loop instead."), null, state.warnings);
    }
    throw Object.assign(new Error("guard_pause"), { guardPause: true, stepIndex: i, step, page, remaining: 0, stopBefore: true });
  }

  // Proof of Done: this step was parked while its work was still running, and the caller has come back to check.
  // It is a RE-CHECK, never a re-run: nothing is clicked or uploaded again. The page is measured against what it
  // showed before the action; the verdict (done, failed, or still working and parked again) follows the same rules.
  const recheckKey = `__proof_recheck_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, recheckKey)) {
    let baseline = null;
    try { baseline = JSON.parse(String(state.inputs[recheckKey])); } catch (_) { baseline = null; }
    delete state.inputs[recheckKey];
    const notebook = baseline ? await openNotebook(ctx, page, baseline) : null;
    const completion = { baseline: baseline || null, sinceMs: Date.now(), attempted: true, notebook };
    const gateV = await confirmCompleted(ctx, state, step, i, page, completion, null);
    await proveStep(ctx, state, step, i, { gate: gateV, notebook });
    ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_rechecked" });
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return;
  }

  // EXEC-49 P5: server.js bound an answer for a popup that blocked THIS (non-fork) step on the previous call.
  if (step.type !== "outcome_fork" && Object.prototype.hasOwnProperty.call(state.inputs, `__fork_choice_${i}`)) {
    if (await answerBlockingPopup(ctx, state, step, page, i, openedTabOf(ctx, steps, i))) return;
  }

  if (state.inputs.__by_hand_note) { state.warnings.push(state.inputs.__by_hand_note); delete state.inputs.__by_hand_note; }

  // Parked for the person to do this very step (stepDoneByHand), and they did: it is never done again.
  if (state.inputs[`__handover_did_${i}`] === true) {
    delete state.inputs[`__handover_did_${i}`];
    state.warnings.push(`Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} was done by hand.`);
    Object.assign(state, { hasExecutedStep: true, prevStepType: step.type, prevPage: page });
    return;
  }

  // A popup the person answered before can show at any time: answer it the same way before this step.
  if (!POPUP_OWNERS.has(step.type)) await applySavedPopup(ctx, state, step, i, page);

  // EXEC-21 (hand-over shape): a step the recording deliberately left for a PERSON, not the
  // agent — 2FA, a CAPTCHA, an e-signature. Like agent_span, this is a planned pause: no
  // selector, no identity_bundle, never reaches executeStep/HANDLERS or the recovery cascade.
  // Two speeds (see handover.js's header): most hand-overs finish inside HANDOVER_INCALL_MS and
  // never leave this function — the person clicks the in-page banner and execution just
  // continues in this same call. If they haven't by then, this throws a distinct non-recovery
  // signal (mirroring agent_span_pause) that server.js parks the page on and returns a pause
  // response for; the SAME armed banner/file/http signals stay live on the parked page, so the
  // eventual resume is driven by the person's own click, not by another MCP call polling in.
  // A resumed call binds `__handover_done_<i>` into inputs (server.js's resume path) after
  // re-validating the page — this interception just consumes that marker and moves on.
  if (step.type === "handover") {
    const doneKey = `__handover_done_${i}`;
    const finish = async (via, inCall) => {
      // The person may have closed the page or left it somewhere else: check again before the next step.
      const revalidated = await handover.revalidate(ctx.tabs, step, ctx.watch).catch((e) => {
        ctx.tracker.emit("step_fail", { si: i, fc: "handover_revalidation_failed" });
        throw stepFailure(step, i, e, null, state.warnings);
      });
      if (via) ctx.tracker.emit("handover_resumed", { si: i, via, inCall });
      state.hasExecutedStep = true;
      state.prevStepType = step.type;
      state.prevPage = revalidated;
    };
    if (Object.prototype.hasOwnProperty.call(state.inputs, doneKey)) {
      delete state.inputs[doneKey];
      return finish(null);
    }
    if (!ctx.context) {
      // No browser context threaded through (e.g. a unit test harness that calls runPlan
      // directly) — fail loud rather than silently skipping the human gate.
      throw stepFailure(step, i, new Error("handover: no browser context available to arm"), null, state.warnings);
    }
    const waited = await waitForPerson(ctx, state, step, i, page);
    if (waited.winner) return finish(waited.winner, true);
    // In-call wait expired — hand the still-armed signal sources to server.js so it can park
    // the page and let the eventual resume drive itself; disarm() is NOT called here, the park
    // owns armed's lifetime until it resumes or discards.
    throw Object.assign(new Error("handover_pause"), { handoverPause: true, stepIndex: i, step, page, armed: waited.armed, dryRun: ctx.dryRun });
  }

  // Engine v2 C4: an author-placed span the caller's agent carries out, one action at a time (see
  // agent_span.js). It also does what the removed ai_review step did: with an `answer` it asks a question and
  // binds the structured reply. A planned pause beside handover: no selector, never reaches
  // executeStep/HANDLERS or the recovery cascade. server.js drives the rounds on the parked page and, when the
  // span ends well, binds `__agent_span_done_<i>` (and `__agent_span_answer_<i>`) into inputs before the resume;
  // this just consumes them. It never asks a person itself, and it fails closed wherever no agent is there to answer.
  if (step.type === "agent_span") {
    const doneKey = `__agent_span_done_${i}`;
    if (Object.prototype.hasOwnProperty.call(state.inputs, doneKey)) {
      delete state.inputs[doneKey];
      const answerKey = `__agent_span_answer_${i}`;
      if (Object.prototype.hasOwnProperty.call(state.inputs, answerKey)) {
        const outputName = (step.answer && step.answer.output_name) || `agent_span_output_${i}`;
        const answer = state.inputs[answerKey];
        state.inputs[outputName] = answer;
        Object.assign(state.inputs, flattenAnswer(outputName, answer));
        delete state.inputs[answerKey];
      }
      state.hasExecutedStep = true;
      state.prevStepType = step.type;
      state.prevPage = page;
      return;
    }
    if (ctx.dryRun) {
      // A preview never lets an agent act on the page: the span is withheld, like a committing step.
      state.dryRunSkipped.push({ index: i, intent: step.intent || step.type });
      ctx.tracker.emit("dry_run_skip", { si: i });
      state.hasExecutedStep = true;
      state.prevStepType = step.type;
      state.prevPage = page;
      return;
    }
    const refuse = (code, message) => {
      ctx.tracker.emit("step_fail", { si: i, fc: code });
      throw stepFailure(step, i, Object.assign(new Error(message), { agentSpanRefused: code }), null, state.warnings);
    };
    if (state.loopDepth > 0 || state.forkDepth > 0) {
      refuse("agent_span_inside_loop", "An agent span cannot run inside a repeated or conditional step.");
    }
    if (ctx.agentSpans === false) {
      refuse("agent_span_no_agent", "This step needs an AI agent to carry it out, and a scheduled run has none. Run it from a chat instead.");
    }
    // Nothing to do when the author's check already holds and no answer is wanted: zero actions, zero tokens.
    if (!step.answer && await agentSpan.untilHolds(page, step.until, state.inputs, await capturePreStepSignature(page))) {
      ctx.tracker.emit("span_done", { si: i, n: 0 });
      state.hasExecutedStep = true;
      state.prevStepType = step.type;
      state.prevPage = page;
      return;
    }
    // At most MAX_AGENT_SPANS_PER_RUN agent parts per run (WF-13, owner decision 2026-11-20). Spans run only at the
    // top level, once each, so the count is this span's place among the plan's free spans; a confirm-only question
    // is a person's yes, not agent work, and never counts. The one over the limit ends the run before it starts.
    if (steps.slice(0, i + 1).filter((s) => s && s.type === "agent_span" && !isConfirmOnlySpan(s)).length > MAX_AGENT_SPANS_PER_RUN
        && !isConfirmOnlySpan(step)) {
      refuse("agent_span_limit",
        `This workflow uses the AI agent more than ${MAX_AGENT_SPANS_PER_RUN} times in one run. Conxa stopped here so it doesn't run away. ` +
        "Remove or merge some of the parts the AI agent does on its own.");
    }
    // The page already says no (an "already exists" under the name just typed): asking "should it go ahead?" for
    // something that cannot succeed is a trap, so the run ends here with the app's own reason (UX-17).
    if (isConfirmOnlySpan(step)) {
      const p = (await probeFaults(page)) || {};
      const fault = classifyFault({ alerts: [...(p.alerts || []), ...(p.invalid || [])], mayHaveActed: true });
      if (fault && fault.source === "text" && (fault.kind === "duplicate" || fault.kind === "validation")) {
        ctx.tracker.emit("step_fail", { si: i, fc: `fault_${fault.kind}` });
        appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: fault.kind, source: "before_confirm" });
        throw stepFailure(step, i, Object.assign(new Error(faultMessage(fault)), { fault: true, faultKind: fault.kind }), null, state.warnings);
      }
    }
    const brief = (s) => String((s && (s.intent || s.description || s.type)) || "").slice(0, 80);
    const span = await agentSpan.begin(page, step, state.inputs, {
      skill: ctx.slug,
      stepsDone: steps.slice(0, i).map(brief).slice(-12),
      stepsAfter: steps.slice(i + 1).map(brief).slice(0, 12),
    });
    ctx.tracker.emit("span_start", { si: i });
    throw Object.assign(new Error("agent_span_pause"), { spanPause: true, stepIndex: i, step, page, span });
  }

  // EXEC-38 — "for each row, do steps A-C". Runs its body through THIS SAME function (recovery,
  // GATE/VERIFY, tab resolution, dry-run's destructive-skip — all of it, for free), which is
  // exactly why executeOneStep was extracted out of a flat loop in the first place. See
  // runForEachStep below.
  // "for_each_rows" is the same loop with a table of values per row. It is its own step type so an engine that does
  // not know it refuses the step ("Unrecognized step type") instead of looping over text and saying Done.
  if (step.type === "for_each" || step.type === "for_each_rows") {
    await runForEachStep(ctx, state, step, page, i);
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return;
  }

  // Run another installed workflow's steps here ("call another workflow"). Like for_each it re-enters
  // THIS function for every step, so tabs, recovery, GATE/VERIFY and dry-run all apply unchanged. See
  // call_workflow.js for everything checked before the run started, and runCallWorkflowStep below.
  if (step.type === "call_workflow") {
    await runCallWorkflowStep(ctx, state, step, page, i);
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return;
  }

  // Outcome fork — "after the previous action the app is in one of several known states". Like
  // for_each it runs its chosen option through THIS SAME function, so the option's steps get tab
  // resolution, GATE/VERIFY, recovery and dry-run's destructive-skip, unlike a best-effort
  // runBranchBody. See fork.js and runForkStep below.
  // A variant branch ("record another way from here"): a wait_for_one_of marked `flow` whose options
  // are whole ways the rest of the workflow can go. Unlike a cookie-banner branch, the chosen body is
  // real workflow, so it runs through THIS function too (recovery, GATE/VERIFY, tabs) and a failure
  // inside it fails the run instead of being swallowed. See runVariantBranchStep.
  if (step.type === "wait_for_one_of" && step.flow === true) {
    await runVariantBranchStep(ctx, state, step, page, i);
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return;
  }

  if (step.type === "outcome_fork") {
    const outcome = await runForkStep(ctx, state, step, page, i);
    // A popup can open after the watch window closed. For the next two steps of this same list, a
    // popup this fork knows is still its popup, not a stranger blocking the click (EXEC-49 G5).
    // Never in a dry run (nothing was closed, so it would be handled twice) or inside an option body.
    state.armedFork = (outcome === "clean" || outcome === "continue") && !ctx.dryRun && !state.forkDepth
      ? { steps, forkIndex: i, until: i + 2, states: step.states }
      : null;
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return;
  }

  // PROD-3-DRYRUN — the one committing action a dry run withholds. Still RESOLVES the step
  // (proves the target is actually findable, the same signal a real run would need) but never
  // dispatches the handler or verifies a post-condition that couldn't have happened. Kept in
  // the loop rather than threaded through every handler — the smallest diff that can never
  // half-execute an action by accident. A resolve failure is a real failure (fail closed: a
  // dry run that can't even find its committing step's target is not a clean preview).
  if (ctx.dryRun && (step.destructive === true || step.consequence_unknown === true)) {
    let resolveErr = null;
    try {
      await resolveStep(page, step, state.inputs);
    } catch (e) {
      resolveErr = e;
    }
    if (resolveErr) {
      resolveErr.earlyDomSnapshot = await captureEarlyDomSnapshot(page, step, state.inputs);
      resolveErr.failedPage = page;
      ctx.tracker.emit("step_fail", { si: i, fc: mapErrorToCode(resolveErr) });
      throw stepFailure(step, i, resolveErr, null, state.warnings);
    }
    state.dryRunSkipped.push({ index: i, intent: step.intent || step.type });
    ctx.tracker.emit("dry_run_skip", { si: i });
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return;
  }

  if (state.armedFork && step.type !== "outcome_fork") await handleLateFork(ctx, state, steps, i, step, page);
  // The page must still be the size the workflow was recorded at: a step on a drifted page (zoomed,
  // clipped) would click the wrong place or find nothing. The host panel repairs it; if it can't, stop.
  const geometry = await checkGeometry(page, ctx);
  if (!geometry.ok) {
    if (geometry.unsupported) {
      if (!ctx.geometryWarned) {
        ctx.geometryWarned = true;
        state.warnings.push("The test browser is not at its normal size and this version of Conxa can't reset it. Buttons may look zoomed or cut off.");
      }
    } else {
      ctx.tracker.emit("step_fail", { si: i, fc: "fault_page_size" });
      appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: "page_size", source: "geometry", live: Array.isArray(geometry.live) ? geometry.live : null });
      const hidden = Array.isArray(geometry.live) && geometry.live[0] === 0;
      throw stepFailure(step, i, Object.assign(new Error(hidden ? PAGE_HIDDEN_MESSAGE : PAGE_SIZE_MESSAGE), { fault: true, faultKind: "page_size" }), null, state.warnings);
    }
  }
  // A robot check is never acted on and never retried: the run stops before the step, and only a hand-over step lets a
  // person do it (human_check.js). A fault, so no recovery tier and no AI ever runs for it.
  const wall = await humanCheckBlocking(page, step);
  if (wall) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fault_human_check" });
    appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: "human_check", source: wall });
    throw stepFailure(step, i, Object.assign(new Error(HUMAN_CHECK_MESSAGE), { fault: true, faultKind: "human_check" }), null, state.warnings);
  }
  // A step that sends a form: every box the run typed for it must still hold what was typed (BUILD-110 (1)).
  await checkTypedBoxes(ctx, state, step, i, page);
  noteBackground(ctx);
  await waitForPageToAnswer(ctx, page, step, i);
  const preShot = await maybeCapturePreStep(page, step);
  const primarySelector = baseSelector(step, state.inputs);
  // Pre-action baseline for the state_changed assertion (only captured when the step actually
  // carries one — cheap, but no reason to pay it on every step).
  const watched = watchedTexts(step, state.inputs);
  const watchedGone = watchedAbsents(step, state.inputs);
  const stateBaseline = needsStateChangedBaseline(step) || watched.length || watchedGone.length ? await capturePreStepSignature(page, watched, watchedGone) : null;
  // Completion gate: what the page shows before the action, so only NEW progress/errors count after.
  // The evidence notebook opens here too: from now until the verdict it writes down what every tab this run
  // owns and every visible frame shows, and the request/response facts, so the gate is not limited to one page.
  let completion = { baseline: null, sinceMs: 0 };
  if (COMPLETION_GATE_ENABLED && isNonIdempotent(step)) {
    const notebook = await openNotebook(ctx, page, null, uploadFileName(step, state.inputs, ctx.steps) || identityNeedle(step, state.inputs));
    completion = { baseline: await captureCompletionBaseline(page, notebook), sinceMs: Date.now(), attempted: true, notebook };
    if (notebook) notebook.fileStep = fileStepAfter(ctx, state, steps, i);
    // The words the person typed as proof are read off the page afterwards: what the page said before is kept to compare.
    if (notebook && hasTypedWords(step.validation && step.validation.effect)) notebook.blocksBefore = await readBlocks(page);
    // What the app already says is wrong, so the look after the plan's last step (or an upload) counts only what is new.
    if (proof.effectKind(step) === "upload" || step === ctx.lastActStep) {
      completion.sigBefore = await capturePreStepSignature(page).catch(() => null);
      completion.faultBefore = await probeFaults(page);
      completion.robotBefore = await robotCheckShowing(page);
    }
  }

  // EXEC-29 — a native dialog blocks the very Playwright call that opens it: click()/fill()/
  // etc. do not resolve until the dialog is answered (this is Chromium/CDP behavior, not
  // something Playwright can be told to skip). Waiting for the FOLLOWING dialog_accept/
  // dialog_dismiss step to drain ctx.dialogQueue — which is what a pack compiled before this
  // fix does, and which HANDLERS["dialog_accept"] still supports below for exactly that
  // reason — therefore deadlocks: that step can never run because this one's action promise
  // never returns. Arming the answer here, one step ahead of dispatch, means Chromium's
  // dialog resolves the instant it opens and THIS step's own action returns normally. Safe to
  // race with the old drain path (answerDialog tolerates being called twice on one dialog —
  // see its comment in handlers.js).
  const nextStep = steps[i + 1];
  completion.nextStep = nextStep;
  const openedTab = openedTabOf(ctx, steps, i, tabsNow(ctx.tabs));
  if (openedTab && state.loopDepth) ignoreOpenTabs(ctx.tabs); // a tab that came late for the last row is not this one's
  // "A later step acts on the row this one made" proves nothing if the name was already on the page: look before acting.
  // Unreadable counts as already there.
  const row = laterCheckOf(step.validation && step.validation.effect);
  if (completion.notebook && row && row.probe.row_step) {
    const name = wantedValue(row.probe.key, state.inputs);
    completion.notebook.rowWasAbsent = !!name && (await countTextAcross(page, name, false, true).catch(() => null)) === 0;
  }
  let unarmDialog = null;
  if (nextStep && (nextStep.type === "dialog_accept" || nextStep.type === "dialog_dismiss")) {
    const onDialog = (dialog) => { answerDialog(dialog, nextStep, state.inputs).catch(() => {}); };
    page.once("dialog", onDialog);
    unarmDialog = () => { try { page.off("dialog", onDialog); } catch (_) {} };
    // A host-owned browser is Electron, which never raises a prompt() (page_scripts.armPrompt): the page is given
    // the recorded answer instead, in every frame, one-shot. A real Chromium keeps the native dialog path above.
    if (ctx.hostOwned && recordedDialogType(nextStep) === "prompt") {
      const answer = nextStep.type === "dialog_dismiss" ? null : promptAnswer(nextStep, state.inputs);
      await Promise.all(page.frames().map((f) => evalOn(f, pageScripts.armPrompt, answer).catch(() => null)));
    }
  }

  // A host-owned browser never shows the page's own OK/Cancel box to a person (BUILD-117 (4).1): where a person may be
  // asked about it, the page's confirm() is swapped for one that refuses at once and tells the run (askAboutNativeQuestion).
  if (ctx.hostOwned) await setBoxShim(page, mayAskAboutBox(ctx, state, step, nextStep) && !POPUP_OWNERS.has(step.type), state);

  let primaryErr = null;
  const queuedBefore =Array.isArray(ctx.dialogQueue) ? ctx.dialogQueue.length : 0; // boxes already open (BUILD-106 (1))
  try {
    const io = { downloadQueue: ctx.downloadQueue, dialogQueue: ctx.dialogQueue, runKeep: state };
    await executeStep(page, step, state.inputs, io);
    await noteTypedBox(ctx, state, step, page);
    failOnUnexpectedAlert(ctx, state, step, i, nextStep, preShot);
    await askAboutNativeQuestion(ctx, state, step, i, page, nextStep, queuedBefore, stateBaseline);
    // "Close it if it shows up" met another popup, or one only a person may answer: nothing was pressed, so "it is gone"
    // is not this step's to prove (PG-50). If it is in the way, the next step names it and puts it to the person.
    const leftOpen = step.type === "try_dismiss" && io.nothingToClose && (io.otherPopup || io.leftOpen);
    // Phase 8: independent post-condition verification.
    const verdict = leftOpen ? { pass: true, results: [] } : await verifyStep(page, step, state.inputs, stateBaseline, ctx.dialogQueue, { openedTab });
    // Fleet-visible audit: one event per step that actually carries assertions, pass or fail,
    // so advisory-assertion decay shows up as a drift signal before it becomes a hard failure.
    emitVerifyResult(ctx, i, verdict);
    if (!verdict.pass) {
      ctx.tracker.emit("verify_fail", { si: i, ch: verdict.channel });
      throw Object.assign(new Error(`Verification failed: ${verdict.channel}`), {
        verifyFail: true,
        verifyResults: verdict.results,
      });
    }
    if (step.type === "try_dismiss" && io.nothingToClose) {
      // "Close it if it shows up", and it did not: nothing was pressed, so "the app accepted the request" can never come
      // (PG-24). Its other checks (the box is gone) were read above. A popup that was closed is proven as always.
      state.notShown = [...asArray(state.notShown).filter((late) => late.step !== step), { step, page }]; // it may show later (closeLate)
      if (io.otherPopup) state.warnings.push(`A popup ("${io.otherPopup}") was left open: it is not the one that was closed while recording.`);
      else if (io.leftOpen) state.warnings.push("A popup was left open: only a person may answer it.");
      if (completion.notebook) closeNotebook(ctx, completion.notebook);
      await proveStep(ctx, state, { ...step, destructive: false, validation: { ...asObject(step.validation), effect: null } }, i, { verify: verdict });
    } else {
      const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
      await proveStep(ctx, state, step, i, { verify: verdict, gate: gateV, preShot, notebook: completion.notebook, filesChosen: io.filesChosen, heldValue: io.heldValue });
    }
    // BUILD-30: set by resolution.js::maybeScrollForVirtualization when this step only
    // resolved after a scroll pass — a distinct success reason so BUILD-28's drift dashboard
    // stops classifying a virtualized row as drift; it isn't a page redesign, it's a scroll
    // position.
    ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_compiled", virtualScroll: !!step._used_virtual_scroll });
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return;
  } catch (err) {
    if (err && err.completionGate) throw err; // the action already happened: never recover into a re-run
    primaryErr = err;
    // The action hung on the page's own OK/Cancel box: ask about it before any evidence is read off a blocked page.
    await askAboutNativeQuestion(ctx, state, step, i, page, nextStep, queuedBefore, stateBaseline);
    primaryErr.earlyDomSnapshot = await captureEarlyDomSnapshot(page, step, state.inputs);
    primaryErr.failedPage = page;
  } finally {
    // A dialog that never opened (this click didn't actually trigger one — drift, a wrong
    // element, whatever) must not stay armed into recovery or a later step: it would wrongly
    // auto-answer the NEXT real dialog this run happens to hit, with an answer meant for a
    // different one. `.once` already self-removes after firing; this is only load-bearing
    // for the case where it never fires.
    if (unarmDialog) unarmDialog();
  }

  // Same reasoning as the auth check below: the caller supplied input the page cannot accept
  // (a folder of 20 files for a single-file upload control). No amount of re-finding the
  // element fixes that, and letting it reach Tier 3+ would spend LLM tokens on a mistake the
  // error message already explains. Fail straight through with that message intact.
  if (primaryErr && primaryErr.badInput) {
    // The dropdown said why itself; a guess that the app was redesigned would only mislead (EZ-93).
    if (primaryErr.shownValue) state.warnings = state.warnings.filter((w) => !w.startsWith("This app may have been redesigned"));
    if (primaryErr.tiedLabels) askWhichOption(ctx, state, step, page, i, primaryErr);
    // A list row that was pressed and then ignored, where the press may have done something all the same.
    if (primaryErr.rowPressed && (step.destructive === true || pageStatus.mutationStarted(page, stepStartedAt))) {
      throw unconfirmedStop(ctx, state, step, i, preShot, ` ${primaryErr.message}`);
    }
    ctx.tracker.emit("step_fail", { si: i, fc: primaryErr.tiedLabels ? "pick_ambiguous" : "bad_input" });
    throw stepFailure(step, i, primaryErr, preShot, state.warnings);
  }

  // The page shows an element with a different name than the recorded one (resolution.js::nameDoubt). Before the cascade:
  // every stage there would refuse the same element again, and the person can be asked (or the run stopped) now.
  if (primaryErr && primaryErr.elementDoubt) {
    if (!primaryErr.mayHaveActed) askWhichElement(ctx, state, step, page, i, primaryErr.doubt, await maySkipChanged(ctx, state, step, page, nextStep));
    ctx.tracker.emit("step_fail", { si: i, fc: "element_changed" });
    throw stepFailure(step, i, Object.assign(primaryErr, { message: elementChangedMessage(i, primaryErr.doubt, !!primaryErr.mayHaveActed) }), preShot, state.warnings);
  }

  // PROD-3 — a bound step whose record can't be uniquely located isn't a selector problem the
  // cascade can fix: every stage re-resolves through the same identity_bundle + entity_binding,
  // so it would just fail the same way seven more times. Fail straight through rather than
  // burning the cascade (or worse, letting some stage relax scoping and act on the wrong row).
  if (primaryErr && primaryErr.entityNotFound) {
    // on_missing: "skip" -- the author said that a record which is provably not on the page means there is
    // nothing to do here (nothing to update, nothing to delete). Only the "list is there, this record is
    // not in it" case qualifies; an ambiguous or unrendered list still fails closed, and skipping a step
    // never acts on a different row. Reported, never silent.
    if (primaryErr.entityAbsent && step.on_missing === "skip") {
      state.skippedByInput.push({ index: i, intent: step.intent || "", input: "record not on the page" });
      state.warnings.push(`Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} was skipped: its record isn't on the page.`);
      if (ctx.onPhase) ctx.onPhase(`step_${i}_skipped_missing`, { step: i });
      return;
    }
    // on_missing: "ask" -- the same provable absence, but the author wants a person to look: the run
    // pauses like a hand-over (banner, file or http signal, then resume at this step) and, once the
    // person says they've dealt with it, tries the step again from the top. Still never acts on
    // another row, and an ambiguous or unrendered list still fails closed.
    if (primaryErr.entityAbsent && step.on_missing === "ask" && ctx.context) {
      const doneKey = `__handover_done_${i}`;
      if (Object.prototype.hasOwnProperty.call(state.inputs, doneKey)) {
        delete state.inputs[doneKey];
        return runStepFrame(ctx, state, steps, i, frame);
      }
      const asked = { ...step, type: "handover", waitFor: "record", message: step.message || `“${step.intent || "This step"}”: its record isn't on the page. Fix that, then click Done.` };
      const waited = await waitForPerson(ctx, state, asked, i, page);
      if (waited.winner) {
        ctx.tracker.emit("handover_resumed", { si: i, via: waited.winner, inCall: true, reason: "on_missing" });
        return runStepFrame(ctx, state, steps, i, frame);
      }
      throw Object.assign(new Error("handover_pause"), { handoverPause: true, stepIndex: i, step: asked, page, armed: waited.armed, dryRun: ctx.dryRun });
    }
    if (primaryErr.tiedLabels) askWhichOption(ctx, state, step, page, i, primaryErr); // several suggestions fit (PG-22)
    ctx.tracker.emit("step_fail", { si: i, fc: "entity_not_found" });
    throw stepFailure(step, i, primaryErr, preShot, state.warnings);
  }

  // A login redirect is an auth condition, not a selector/DOM problem the T1/T2 cascade can
  // fix — running it anyway just burns ~10s against a login page before server.js's own
  // isAuthFailure check (which triggers the re-auth window) gets a turn. Skip straight to
  // stepFailure so that check runs immediately.
  // A popup asking for the same thing is one too: the run goes to the site's own login page (server.js), never the popup.
  const signIn = await signInPopup(ctx, state, steps, step, page);
  if (signIn || await isAuthFailure(page, steps, step)) {
    if (signIn) Object.assign(primaryErr, { signInPopup: true, decisionDialog: { title: signIn.title, buttons: signIn.buttons } });
    if (primaryErr.mayHaveActed || primaryErr.verifyFail) primaryErr.actionMayHaveTakenEffect = true;
    ctx.tracker.emit("step_fail", { si: i, fc: "auth_failure" });
    throw stepFailure(step, i, primaryErr, preShot, state.warnings);
  }

  // EXEC-37 — settle-detection fallback, before the recovery cascade. A currently-passing run
  // never reaches this: only a step that already failed gets one more chance, once the page
  // visibly stops changing (no DOM/text churn, no visible busy indicator). Two shapes, matching
  // what already happened:
  //   - the action itself may have never dispatched (verifyFail unset AND the withLocator seam
  //     never marked mayHaveActed): safe to retry the whole action + verify once settled.
  //   - the action may already have landed — either its post-condition just didn't hold yet
  //     (verifyFail) or the dispatch itself may have fired before throwing (mayHaveActed, same
  //     signal cascade.js's own guard uses at EXEC-24): re-clicking risks a double-submit on a
  //     non-idempotent step (step_utils.js::isNonIdempotent) — so only re-verify, never re-act.
  let mayHaveActed = !!(primaryErr.verifyFail || primaryErr.mayHaveActed);
  if (SETTLE_RETRY_ENABLED && !primaryErr.partlyDone) {
    const settle = await waitForSettle(page, { budgetMs: SETTLE_BUDGET_MS, pollMs: SETTLE_POLL_MS }).catch(() => null);
    if (settle && settle.waitedMs > SETTLE_POLL_MS) {
      if (mayHaveActed) {
        ctx.tracker.emit("settle_retry", { si: i, waited: settle.waitedMs, phase: "verify", ok: settle.settled });
        const verdict2 = await verifyStep(page, step, state.inputs, stateBaseline, ctx.dialogQueue, { capMs: RECHECK_CAP_MS, openedTab }).catch(() => null);
        // "Nothing to check" passes verification, and so does an optional check that said "no", but neither proves anything
        // about an action that threw: only a check that was made and held counts. Otherwise the step goes on to recovery.
        if (provesLanded(verdict2, stateBaseline)) {
          emitVerifyResult(ctx, i, verdict2);
          const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
          await proveStep(ctx, state, step, i, { verify: verdict2, gate: gateV, preShot, notebook: completion.notebook });
          await noteTypedBox(ctx, state, step, page);
          ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_compiled_settled" });
          state.hasExecutedStep = true;
          state.prevStepType = step.type;
          state.prevPage = page;
          return;
        }
      } else {
        ctx.tracker.emit("settle_retry", { si: i, waited: settle.waitedMs, phase: "action", ok: settle.settled });
        try {
          const io2 = { downloadQueue: ctx.downloadQueue, dialogQueue: ctx.dialogQueue, runKeep: state };
          await executeStep(page, step, state.inputs, io2);
          await noteTypedBox(ctx, state, step, page);
          const verdict2 = await verifyStep(page, step, state.inputs, stateBaseline, ctx.dialogQueue, { openedTab });
          emitVerifyResult(ctx, i, verdict2);
          if (verdict2.pass) {
            const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
            await proveStep(ctx, state, step, i, { verify: verdict2, gate: gateV, preShot, notebook: completion.notebook, filesChosen: io2.filesChosen, heldValue: io2.heldValue });
            ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_compiled_settled" });
            state.hasExecutedStep = true;
            state.prevStepType = step.type;
            state.prevPage = page;
            return;
          }
          primaryErr = Object.assign(new Error(`Verification failed after settle: ${verdict2.channel}`), {
            verifyFail: true,
            verifyResults: verdict2.results,
          });
        } catch (retryErr) {
          if (retryErr && retryErr.completionGate) throw retryErr;
          primaryErr = retryErr;
          primaryErr.earlyDomSnapshot = await captureEarlyDomSnapshot(page, step, state.inputs);
          primaryErr.failedPage = page;
        }
        mayHaveActed = !!(primaryErr.verifyFail || primaryErr.mayHaveActed); // this second try may have acted (PG-29)
      }
    }
  }

  // EXEC-49 — the app itself says it cannot go on as asked (expired sign-in, no access, offline,
  // rate limit, duplicate data, a rejected form, a record that is gone). Re-finding the element
  // cannot fix that and an agent round would only spend tokens, so stop here with a typed reason.
  // Runs only for a step that already failed, after settle so a transient "Saving..." alert is gone.
  const fault = await detectFault(ctx, page, step, { mayHaveActed, sinceMs: stepStartedAt, nextStep, notebook: completion.notebook, inputs: state.inputs });
  if (fault) {
    ctx.tracker.emit("step_fail", { si: i, fc: `fault_${fault.kind}` });
    appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: fault.kind, source: fault.source });
    throw stepFailure(step, i, Object.assign(new Error(faultMessage(fault)), { fault: true, faultKind: fault.kind }), preShot, state.warnings);
  }

  // The open list no longer has the recorded choice, but has near ones (MD-48). Here and not sooner: a slow list had its
  // second look above. No recovery stage can choose, so the person is asked, or the run stops.
  if (primaryErr.optionMissing && primaryErr.tiedLabels) {
    askWhichOption(ctx, state, step, page, i, primaryErr);
    ctx.tracker.emit("step_fail", { si: i, fc: "pick_ambiguous" });
    throw stepFailure(step, i, Object.assign(primaryErr, { badInput: true }), preShot, state.warnings);
  }

  // Some presses of a "press it N times" step were made: doing the step again would start the count over, and no check can
  // tell how many counted.
  if (primaryErr.partlyDone) throw unconfirmedStop(ctx, state, step, i, preShot, " It was pressed some of the times it should be.");

  // The press ran into its own time limit after it was sent (a busy page answers late), and the file the recording saw
  // come straight from it is here (fileStepAfter: none was waiting before): it worked (PG-29). Never a press the page
  // said went to something else.
  if (mayHaveActed && !primaryErr.verifyFail && !primaryErr.clickNotReceived && completion.notebook && completion.notebook.fileStep && ctx.downloadQueue.length) {
    const verdict = await verifyStep(page, step, state.inputs, stateBaseline, ctx.dialogQueue, { capMs: RECHECK_CAP_MS, openedTab }).catch(() => null);
    if (verdict && verdict.pass) { // a check the step must meet still counts
      const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
      await proveStep(ctx, state, step, i, { verify: verdict, gate: gateV, preShot, notebook: completion.notebook });
      ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_compiled_settled" });
      state.hasExecutedStep = true;
      state.prevStepType = step.type;
      state.prevPage = page;
      return;
    }
  }

  // The step's action ran and sent data to the app (a save, a submit), but its result never showed. Doing it again
  // could save or send twice, and no recovery stage can tell, so nothing re-runs it: the run stops and says so.
  // Background traffic seen on earlier steps is not counted (evidence.js). Only steps that cannot be done twice
  // have a notebook, so a fill or a plain read still recovers as before.
  if (mayHaveActed && completion.notebook && completion.notebook.mutationStarted()) {
    ctx.tracker.emit("step_fail", { si: i, fc: "sent_no_result" });
    // What actually failed, for the local log: the sentence below replaces it (MD-04: a calendar part never found).
    // Only the first line, what was waited for and whether the press was made, never Playwright's own echo of a typed value.
    const why = String((primaryErr && primaryErr.message) || "").split("\n")
      .filter((line, n) => n === 0 || /waiting for locator|performing (dbl)?click action|click action done/.test(line)).join(" ").slice(0, 300);
    appendRecoveryEvent({ event: "recovery_skipped", slug: ctx.slug, step_index: i, reason: "action-sent-request", error: why });
    const cause = Object.assign(new Error(
      "This step sent its data to the app, but the result it showed when it was recorded didn't appear. "
      + "It was not tried again, so nothing is sent twice. Check the app before running this again."),
    { fault: true, faultKind: "unconfirmed", actionMayHaveTakenEffect: true, recoveryHaltReason: "action-sent-request" });
    // The app took the data and nothing could read the result (it may be drawn on a canvas): the run's verdict is
    // "couldn't confirm", the same as any other unreadable result, never a plain failure (BUILD-107 (4)). Still an error.
    throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), {
      couldntConfirm: true,
      proof: { steps: state.proof.steps.slice(), notes: state.proof.notes.slice() },
    });
  }

  // EXEC-24 — seed the guard with what we already know about the primary attempt. Two ways
  // the step's action may already have run: it threw from inside the action callback
  // (`mayHaveActed`, set at the withLocator seam), or it completed and only its post-condition
  // failed (`verifyFail`) — that one definitely acted. `stateBaseline` is the page as it was
  // before this step touched anything, which is what the guard compares against.
  const guard = createActionGuard(step, {
    acted: !!(primaryErr && (primaryErr.mayHaveActed || primaryErr.verifyFail)),
    openedTab,
    sent: () => !!completion.notebook && completion.notebook.mutationStarted(),
    signature: needsStateChangedBaseline(step) ? stateBaseline : null, // a baseline taken only for text counts is not a page signature
  });
  // Several suggestions hold the typed words: a watched run asks which, every other run goes on to stop as before (PG-22).
  if (primaryErr.ambiguous && primaryErr.tiedLabels && !mayHaveActed) askWhichOption(ctx, state, step, page, i, primaryErr);

  const recovered = await recoverStep(page, step, state.inputs, ctx.slug, i, primarySelector, ctx.tracker, primaryErr, ctx.cancelCheck, stateBaseline, guard, ctx.dialogQueue, ctx.runCtx);
  if (!recovered) {
    if (guard.blocked) {
      primaryErr.recoveryHaltReason = guard.blocked;
      if (guard.blocked !== "destructive-no-guess") primaryErr.actionMayHaveTakenEffect = true;
    }
    // A press that did reach the page, the first one or a recovery stage's, is never reported as nothing done.
    if (guard.acted) primaryErr.actionMayHaveTakenEffect = true;
    // PROD-3: an irreversible step recovery could not heal is never handed to the agent for a
    // candidate override, whichever stage it stopped at — a step_overrides pick is
    // re-identification by another name, the one thing a destructive step must never do. This
    // used to be implied by cascade.js halting before Layer 2 and setting `destructive-no-guess`
    // on the guard; now that the same-element Layer 2 stages run for destructive steps too, the
    // rule is stated here instead of inferred from where the cascade stopped.
    if (step.destructive === true) primaryErr.destructiveHalt = true;
    // A recovery stage found only elements with other names (or look-alikes): a person chooses, or the run stops.
    if (step._doubt && step._doubt.placed) {
      if (!guard.acted && !mayHaveActed) askWhichElement(ctx, state, step, page, i, step._doubt);
    } else if (step._doubt) {
      Object.assign(primaryErr, { elementDoubt: true, doubt: step._doubt, message: elementChangedMessage(i, step._doubt, guard.acted) });
      if (!guard.acted && !mayHaveActed) askWhichElement(ctx, state, step, page, i, step._doubt, await maySkipChanged(ctx, state, step, page, nextStep));
      ctx.tracker.emit("step_fail", { si: i, fc: "element_changed" });
      throw stepFailure(step, i, primaryErr, preShot, state.warnings);
    }
    if (primaryErr.resolveMiss && !guard.acted && !mayHaveActed && !primaryErr.decisionDialog
        && await missingStepSkipped(ctx, state, step, page, i, nextStep)) return;
    if (primaryErr.resolveMiss && !guard.acted && !mayHaveActed && !primaryErr.decisionDialog && await stepDoneByHand(ctx, state, step, i, page)) {
      state.hasExecutedStep = true;
      state.prevStepType = step.type;
      state.prevPage = page;
      return;
    }
    if (primaryErr.decisionDialog) {
      emitAppObs(ctx.tracker, i, safePageUrl(page), primaryErr.decisionDialog.title, primaryErr.decisionDialog.buttons, false);
      // "Close it if it shows up", and it shows only now: done as recorded, then this step again, once.
      if (!guard.acted && !mayHaveActed && !frame.lateClosed && await closeLate(ctx, state, i, page)) {
        frame.lateClosed = true;
        return runStepFrame(ctx, state, steps, i, frame);
      }
      // Typing the same words again changes nothing, so a box that did not keep them may be filled again (PG-46).
      const mayRepeat = (!guard.acted && !mayHaveActed) || (primaryErr.verifyFail && ["fill", "type"].includes(step.type));
      const pressedAndSent = guard.acted && guard.sent(); // both ways on from here do the step again (PG-29)
      // The popup showed after this step began: answer it as saved, then do the step again, once.
      if (!pressedAndSent && !frame.popupRetried && step.destructive !== true && await applySavedPopup(ctx, state, step, i, page, primaryErr.decisionDialog)) {
        frame.popupRetried = true;
        return runStepFrame(ctx, state, steps, i, frame);
      }
      if (!pressedAndSent) await askAboutBlockingPopup(ctx, state, step, page, i, primaryErr, stateBaseline);
      if (mayRepeat && await popupHandedOver(ctx, state, step, page, i, primaryErr.decisionDialog, frame)) {
        return runStepFrame(ctx, state, steps, i, frame);
      }
    }
    ctx.tracker.emit("step_fail", { si: i, fc: mapErrorToCode(primaryErr) });
    throw stepFailure(step, i, primaryErr, preShot, state.warnings);
  }

  // Phase 9: emit a structured drift signal for the fleet flywheel (admin-gated; never
  // mutates the local pack). `recovered` carries the winning tier/method when available.
  const klass = classifyException(primaryErr);
  ctx.tracker.emit("repair_event", buildRepairEvent(step, i, {
    tier: recovered && recovered.tier ? recovered.tier : "L2",
    method: recovered && recovered.method ? recovered.method : "",
    klass,
    driftHint: remedyFor(klass),
  }));

  emitVerifyResult(ctx, i, guard.lastVerify);
  const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
  await proveStep(ctx, state, step, i, { verify: guard.lastVerify || null, gate: gateV, recovered: true, preShot, notebook: completion.notebook });
  await noteTypedBox(ctx, state, step, page);
  state.recoveredSteps++;
  state.hasExecutedStep = true;
  state.prevStepType = step.type;
  state.prevPage = page;
}

module.exports = {
  executeOneStep,
};
