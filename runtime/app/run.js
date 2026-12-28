"use strict";
// run.js — run-plan ORCHESTRATION and the stable public barrel for the run engine.
//
// The engine was decomposed along its natural seams (behavior-preserving); the
// one-way dependency direction is:
//   run_plan (this file)
//     → cascade.js        (Tier 1/2 recovery ladder + remedies)
//     → handlers.js       (action dispatch table, branch primitives, executeStep)
//     → assertions.js     (post-condition VERIFY family)
//     → locators.js       (withLocator modes, selector derivation, action helpers)
//     → resolution.js     (frame roots, identity-bundle resolution, GATE, override gate)
//       → interpolate.js · step_utils.js · run_config.js · recovery_log.js
//         uploads.js · retry_budget.js (leaves)
//
// Everything below remains exported from here unchanged — server.js and the
// test suite import through this barrel.

const { mapErrorToCode } = require("./tracker");
const { plainCause } = require("./errors");
const { classifyException, remedyFor, buildRepairEvent } = require("./recovery");
const { detectPreExecDrift } = require("./drift");
const { compareEnvironment } = require("./env_match");
const pageScripts = require("./page_scripts");
const { evalOn, countOn, EVAL_TIMED_OUT } = require("./page_eval");
const { SIGN_IN_PAGE_RE, SSO_HOP_RE, pathOf } = require("./login_paths");
const { createTabRegistry, resolveStepPage, stepInheritsPage, shownAnswer, tabsNow, ignoreOpenTabs, freshTabs } = require("./tabs");

const { appendRecoveryEvent, enterStepScope } = require("./recovery_log");
const { interpolate } = require("./interpolate");
const { followStartOrigin } = require("./start_origin");
const { MAX_CALL_DEPTH } = require("./call_workflow");
const fork = require("./fork");
const pickMemory = require("./pick_memory");
const popupMemory = require("./popup_memory");
const stepSkipMemory = require("./step_skip_memory");
const learnedSteps = require("./learned_steps");
const { fingerprintName } = require("./accessible_name");
const { normLabel } = require("./choice");
const pageStatus = require("./page_status");
const { isSecretInput } = require("./redact");
const { classifyFault, alertFault, faultMessage, wallAfter } = require("./fault_classify");
const appKnowledge = require("./app_knowledge");
const {
  PAGE_LOAD_TIMEOUT_MS,
  RUN_RETENTION_MS,
  SETTLE_RETRY_ENABLED,
  SETTLE_BUDGET_MS,
  RECHECK_CAP_MS,
  SETTLE_POLL_MS,
  MAX_LOOP_ITERATIONS,
  COMPLETION_GATE_ENABLED,
  COMPLETION_BUDGET_MS,
  COMPLETION_SHORT_MS,
  NETWORK_GRACE_MS,
  COMPLETION_START_GRACE_MS,
} = require("./run_config");
const { waitForSettle } = require("./settle");
const { waitForCompletion, captureCompletionBaseline, completionMessage, DEADLINE_MARGIN_MS } = require("./completion");
const proof = require("./proof");
const evidence = require("./evidence");
const effectProbes = require("./effect_probes");
const { freshLook } = require("./fresh_look");
const { runLooks, watchForWords, wantedIdentity, wantedValue, readBlocks, hasTypedWords } = require("./result_probes");
const { isNonIdempotent, asArray, asObject } = require("./step_utils");
const { checkRetryBudget: _checkRetryBudget, clearRetryBudget } = require("./retry_budget");
const {
  rootCandidates,
  frameScopedInventory,
  captureEarlyDomSnapshot,
  gateLocator,
  validateOverrideSelector,
  resolveStep,
  askedName,
  enumerateRows,
  splitListInput,
  readTableRows,
} = require("./resolution");
const {
  stepAssertions,
  capturePreStepSignature,
  changeProves,
  provesLanded,
  verifyStep,
  hasRequiredAssertion,
  needsStateChangedBaseline,
  watchedTexts,
  watchedAbsents,
  pollNegative,
  pollPositive,
  countTextAcross,
} = require("./assertions");
const {
  baseSelector,
  clickFirst,
} = require("./locators");
const {
  NOOP_STEP_TYPES,
  probePresent,
  executeStep,
  enrichStepsWithRecovery,
  applyStepOverrides,
  answerDialog,
  openedInTab,
  recordedDialogType,
  promptAnswer,
  restoreClipboard,
} = require("./handlers");
const {
  recoverWithSelector,
  a11yRecoveryName,
  layer1Ladder,
  recoverStep,
  createActionGuard,
  maybeCapturePreStep,
} = require("./cascade");
const { checkGeometry } = require("./page_geometry");
const { HUMAN_CHECK_MESSAGE, humanCheckBlocking, robotCheckShowing } = require("./human_check");
const {
  resolveUploadPaths,
  extractZipOnce,
  uniqueDownloadName,
} = require("./uploads");
const handover = require("./handover");
const agentSpan = require("./agent_span");
const { popupInTheWay, printed, asksToSignIn } = require("./dismiss_patterns");

// checkRetryBudget is exported for server.js's budget enforcement; kept under its
// own name to make the "budget is checked there, not here" split explicit.
const checkRetryBudget = _checkRetryBudget;

// Step types that may trigger a real page navigation and need waitForLoadState after them.
// tab_open/tab_switch/popup are included so the first real step after a tab-boundary marker
// gets a load wait too — the marker itself is a no-op, but the tab it names may still be
// mid-navigation (e.g. a target=_blank popup that opens at about:blank).
const NAVIGATION_STEP_TYPES = new Set([
  "navigate", "browser_back", "browser_forward", "click", "dblclick", "right_click", "repeat_click",
  "keyboard_shortcut",
  "if_present", "try_dismiss", "wait_for_one_of", "outcome_fork",
  "tab_open", "tab_switch", "popup",
]);

// Only wait for page load when the previous step could have triggered navigation.
async function waitForPageLoad(page, prevType) {
  if (!prevType || !NAVIGATION_STEP_TYPES.has(prevType)) return;

  await page.waitForLoadState("domcontentloaded", { timeout: PAGE_LOAD_TIMEOUT_MS }).catch(() => {});
  if (process.env.CONXA_WAIT_NETWORKIDLE === "1") {
    // networkidle never fires on analytics-heavy sites, so it never inherits the full
    // page-load budget — capped independently of how high PAGE_LOAD_TIMEOUT_MS is set.
    await page.waitForLoadState("networkidle", { timeout: Math.min(PAGE_LOAD_TIMEOUT_MS, 8000) }).catch(() => {});
  }
}

// Nothing else ever deletes a finished run's workspace (W-7), so files accumulate under
// {CONXA_DATA_DIR}/runs/ forever. Sweep it at the start of every execution — rather than
// hooking success/failure/cancel/park separately — so cleanup runs no matter how the
// *previous* run ended. Never touches the run currently starting up.
function sweepOldRuns(runsBaseDir, maxAgeMs = RUN_RETENTION_MS, excludeRunId = null) {
  let entries;
  try { entries = require("fs").readdirSync(runsBaseDir, { withFileTypes: true }); }
  catch (_) { return; }
  const cutoff = Date.now() - maxAgeMs;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === excludeRunId) continue;
    const dir = require("path").join(runsBaseDir, entry.name);
    try {
      if (require("fs").statSync(dir).mtimeMs < cutoff) {
        require("fs").rmSync(dir, { recursive: true, force: true });
      }
    } catch (_) { /* retried on next run */ }
  }
}

// Shared by Build Studio and Conxa Execute, so it names neither app and does not say "test".
const PAGE_SIZE_MESSAGE = "The browser is not showing the page at its normal size, so a click could land in the wrong place and this step could not be trusted. If the window is minimized, bring it back, then run it again.";
// A minimized (or hidden) window leaves the page no size at all: say how to bring it back.
const PAGE_HIDDEN_MESSAGE = "The window showing this run's browser is minimized or hidden, so the page could not be shown and this step could not be trusted. Bring the window back and run it again.";

function stepFailure(step, stepIndex, cause, preShot, warnings) {
  // Shaped once here (the single funnel every step failure passes through) rather than at each
  // of the 5 places downstream that interpolate err.message into a response — see errors.js.
  // rawMessage keeps the original text (with Playwright's "Call log:" trace) for evidence/logs;
  // err.message itself is now "<plain summary> (<technical detail>)", never the raw dump.
  const rawMessage = cause && cause.message ? cause.message : String(cause);
  const { summary, detail } = plainCause(cause instanceof Error ? cause : new Error(rawMessage));
  const err = new Error(`Step ${stepIndex + 1} (${step.type}) failed: ${summary}${detail ? ` (${detail})` : ""}`);
  err.rawMessage = rawMessage;
  err.failedAt = stepIndex;
  err.failedStep = step;
  err.preShot = preShot;
  // EXEC-36/BUILD-28(a) — plain-language drift/environment-mismatch warnings accumulated over
  // the run so far, so a run that fails BECAUSE of one says so instead of reporting an ordinary
  // selector/timing failure. See server.js/failure_response.js for where these surface.
  if (Array.isArray(warnings) && warnings.length) err.warnings = warnings.slice();
  // `cause` (primaryErr) carries fields the caller needs but that this wrapper Error previously
  // dropped — earlyDomSnapshot silently never reached _buildFailureResponse, so its "prefer the
  // failure-moment snapshot" comment was dead code; verifyResults/override-validation details
  // were similarly lost.
  if (cause) {
    if (Array.isArray(cause.earlyDomSnapshot)) err.earlyDomSnapshot = cause.earlyDomSnapshot;
    if (cause.verifyFail) {
      err.verifyFail = true;
      err.verifyResults = cause.verifyResults;
    }
    if (cause.overrideValidationFailed) {
      err.overrideValidationFailed = true;
      err.overrideReason = cause.overrideReason;
      err.overrideCandidates = cause.overrideCandidates;
    }
    // EXEC-24: the recovery cascade refused to act again because an earlier attempt may
    // already have taken effect. The agent tier needs to know that before it reasons about a
    // page whose state it cannot otherwise account for; a destructive step fails closed on it.
    if (cause.actionMayHaveTakenEffect) err.actionMayHaveTakenEffect = true;
    if (cause.recoveryHaltReason) err.recoveryHaltReason = cause.recoveryHaltReason;
    if (cause.destructiveHalt) err.destructiveHalt = true;
    if (cause.frameNotFound) err.frameNotFound = true;
    // Dropped here until now, so the class of a find-failure was lost before it reached the evidence.
    if (cause.ambiguous) err.ambiguous = true;
    if (cause.resolveMiss) err.resolveMiss = true;
    if (cause.notANumber) err.notANumber = true;
    if (cause.rowFound) err.rowFound = true;
    if (Array.isArray(cause.signalCounts)) err.signalCounts = cause.signalCounts;
    if (Array.isArray(cause.ambiguousCandidates)) err.ambiguousCandidates = cause.ambiguousCandidates;
    if (cause.entityNotFound) err.entityNotFound = true;
    if (cause.entityAbsent) err.entityAbsent = true;
    if (cause.tabNotFound) err.tabNotFound = true;
    if (cause.failedPage) err.failedPage = cause.failedPage;
    // EXEC-30: Tier A's known-pattern ladder saw an INTERCEPTED failure and cleared nothing —
    // tell the agent tier this looks like an unrecognized overlay, not a plain missing element.
    if (cause.unknownOverlay) err.unknownOverlay = true;
    // Deliberate stops, not exhausted recovery: without these flags the wrapper looked like an
    // ordinary selector failure, so server.js parked it and handed it to an armed Tier B round.
    if (cause.forkDecisionNeeded) err.forkDecisionNeeded = true;
    if (cause.badInput) err.badInput = true;
    if (Array.isArray(cause.tiedLabels)) err.tiedLabels = cause.tiedLabels;
    if (cause.shownValue) err.shownValue = true;
    if (cause.elementDoubt) { err.elementDoubt = true; err.doubt = cause.doubt; }
    if (cause.fileNotDownloaded) err.fileNotDownloaded = true;
    if (cause.agentSpanRefused) err.agentSpanRefused = cause.agentSpanRefused;
    if (cause.handoverFailed) err.handoverFailed = true;
    if (cause.handoverTimedOut) err.handoverTimedOut = true;
    if (cause.fault) {
      err.fault = true;
      err.faultKind = cause.faultKind;
    }
    if (cause.decisionDialog) err.decisionDialog = cause.decisionDialog;
    if (cause.signInPopup) err.signInPopup = true;
    if (cause.leftOpenSurface) err.leftOpenSurface = cause.leftOpenSurface;
  }
  return err;
}

// Steps that answer a popup the step before them opened: a native dialog waiting for one of them is expected.
const POPUP_OWNERS = new Set(["dialog_accept", "dialog_dismiss", "outcome_fork"]);

// A native alert() no step answers (the recording never saw it): the app said something mid-run ("Session expired").
// It is taken off the queue, closed with its only button (an alert asks nothing, so closing it decides nothing) and
// returned as a fault quoting it. Null when none is waiting or `owner` (the step that would answer it) is a popup step.
// A confirm() or prompt() is a question and is never answered here.
function unexpectedAlert(ctx, owner) {
  if (owner && POPUP_OWNERS.has(owner.type)) return null;
  const q = ctx && Array.isArray(ctx.dialogQueue) ? ctx.dialogQueue : null;
  const at = q ? q.findIndex((d) => d && typeof d.type === "function" && d.type() === "alert") : -1;
  if (at < 0) return null;
  const [d] = q.splice(at, 1);
  Promise.resolve().then(() => d.accept()).catch(() => {}); // already closed (an Electron view closes it itself)
  return alertFault(typeof d.message === "function" ? d.message() : "");
}

// Ends the run on an unexpected alert. The action already ran, so the failure never enters recovery (a re-click could
// do the work twice): `completionGate` sends it straight out, like every other after-the-action stop.
function failOnUnexpectedAlert(ctx, state, step, i, owner, preShot) {
  const f = unexpectedAlert(ctx, owner);
  if (!f) return;
  ctx.tracker.emit("step_fail", { si: i, fc: `fault_${f.kind}` });
  appendRecoveryEvent({ event: "fault_detected", slug: ctx.slug, step_index: i, kind: f.kind, source: "alert" });
  const cause = Object.assign(new Error(faultMessage(f)), { fault: true, faultKind: f.kind, actionMayHaveTakenEffect: true });
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}

// What the app says is wrong, read in every frame of the page: a form inside an iframe shows its refusal there.
// faultProbe()'s lists joined, or null when no frame could be read. The heading is the page's own (first frame).
async function probeFaults(page, arg) {
  const frames = typeof page.frames === "function" ? page.frames().slice(0, 12) : [];
  const seen = (await Promise.all((frames.length ? frames : [page]).map((f) => evalOn(f, pageScripts.faultProbe, arg).catch(() => null))))
    .filter((p) => p && p !== EVAL_TIMED_OUT);
  if (!seen.length) return null;
  const all = (key) => seen.flatMap((p) => p[key] || []);
  return {
    offline: seen.some((p) => p.offline),
    alerts: all("alerts"), invalid: all("invalid"), mine: all("mine"), near: all("near"), fields: all("fields"),
    invalidCount: seen.reduce((n, p) => n + (p.invalidCount || 0), 0),
    passwordBox: seen.some((p) => p.passwordBox),
    heading: seen[0].heading,
  };
}

// EXEC-49 — is this failed step's page showing the app's own refusal? Null when it is not, when a
// popup is asking the person to choose (that is a decision, never a fault), when the step is a fork
// (it handles its own popups), or when a native dialog the next step answers has the renderer blocked.
// An alert nobody answers, and a data-changing request whose connection dropped, are faults.
async function detectFault(ctx, page, step, { mayHaveActed, sinceMs, nextStep = null, notebook = null, inputs = {} }) {
  if (step.type === "outcome_fork") return null;
  const alert = unexpectedAlert(ctx, nextStep);
  if (alert) return alert;
  if (ctx.dialogQueue && ctx.dialogQueue.length) return null;
  const dlg = await evalOn(page, pageScripts.dialogProbe).catch(() => null);
  if (dlg && dlg !== EVAL_TIMED_OUT && fork.isDecisionDialog(dlg)) return null;
  // What this run typed, so a refusal beside one of those boxes is known to be about this run. Never a secret.
  const typed = Object.entries(inputs || {})
    .filter(([k, v]) => !k.startsWith("__") && !isSecretInput(k) && (typeof v === "string" || typeof v === "number"))
    .map(([, v]) => String(v).trim()).filter(Boolean);
  const p = (await probeFaults(page, { typed })) || {};
  const seen = pageStatus.recent(page, sinceMs);
  const lost = notebook ? notebook.mutationFailure() : pageStatus.mutationFailure(page, sinceMs);
  let fault = classifyFault({
    alerts: [...(p.alerts || []), ...(p.invalid || [])],
    mine: p.mine,
    near: p.near,
    offline: !!p.offline,
    status: seen ? seen.status : null,
    dropped: lost ? lost.why : null,
    mayHaveActed,
  });
  const fields = Array.isArray(p.fields) ? p.fields.filter((f) => f && f.text) : [];
  // The browser itself refused a value the person tried to send ("Please fill out this field."): a rejected form,
  // whatever its words are. Only for a step that may have acted, like any other text the page shows.
  const refused = !fault && mayHaveActed && fields.find((f) => f.native);
  if (refused) fault = { kind: "validation", source: "text", evidence: String(refused.text).slice(0, 120) };
  // Name the field the refusal is about when the message came from one (BUILD-107 (2)).
  if (fault && fault.source === "text") {
    const owner = fields.find((f) => f.field && String(f.text).replace(/\s+/g, " ").trim().startsWith(fault.evidence.slice(0, 60)));
    if (owner) fault.field = owner.field;
  }
  return fault && fault.kind === "auth_expired" && landedAsRecorded(step, page) ? null : fault;
}

// Completion gate (completion.js): "the action ran" is not "the action finished". Called once a step
// has passed its own check, before the run moves on. An upload and the plan's last acting step wait
// for the work to really finish and fail when the app says it did not; every other acting step only
// waits (bounded) for visible progress to clear. The action already happened, so a failure here never
// enters recovery: re-running it could upload or submit twice (callers rethrow `completionGate`).
//
// Returns what the gate found (so proveStep can count it as a check), or null when it did not run.
// "no_sign", "cant_tell" and "still_working" are not failures here: proveStep turns them into a
// verdict, so they are never a silent pass and never a false failure.
async function confirmCompleted(ctx, state, step, i, page, completion, preShot) {
  try {
    return await confirmCompletedInner(ctx, state, step, i, page, completion, preShot);
  } finally {
    // The verdict is in (or the step is failing): stop listening, whatever the outcome.
    if (completion.notebook) closeNotebook(ctx, completion.notebook);
  }
}

// The one file an upload step sends, by name, or null (not an upload, several files, or no readable path). Only the
// name is ever used, and only to look for it on a page.
function uploadFileName(step, inputs, steps = null) {
  // A press that sends the files an earlier step chose ("choose files, then press Upload") has no file of its own: its
  // fresh_look check names that pick (probe.file_from = the pick's step key), and the pick's file is looked for.
  if (step && step.type !== "upload" && Array.isArray(steps)) {
    const checks = asArray(asObject(asObject(step.validation).effect).checks);
    const look = checks.find((c) => c && c.probe && c.probe.type === "fresh_look" && c.probe.file_from);
    const pick = look && steps.find((s) => s && s.source_step_key === look.probe.file_from);
    if (pick) return uploadFileName(pick, inputs);
  }
  if (!step || step.type !== "upload") return null;
  try {
    const paths = resolveUploadPaths(interpolate(String(step.value ?? ""), inputs));
    return paths.length === 1 ? require("node:path").basename(paths[0]) : null;
  } catch (_) {
    return null;
  }
}

// The value a step's row_with_identity check wants to find on the page more often than before, or null. Counted on the
// page before the action (the notebook's `nameCountBefore`), so only the same needle can be looked for afterwards.
function identityNeedle(step, inputs) {
  const effect = step && step.validation && step.validation.effect;
  const check = effect && Array.isArray(effect.checks) && effect.checks.find((c) => c && c.probe
    && c.probe.type === "row_with_identity" && !(c.calibrated === false && effectProbes.hasBasis(c)));
  return check ? wantedIdentity(check.probe, inputs) : null;
}

// How the app this page belongs to words progress, success and failure (learned from its recordings, shipped in
// app_knowledge.json). Empty when nothing is known: the English defaults then decide alone.
function appSignals(ctx, page) {
  try {
    return appKnowledge.signalsFor(ctx.appKnowledge, appKnowledge.hostOf(typeof page.url === "function" ? page.url() : ""));
  } catch (_) {
    return { progress: null, success: null, failure: null };
  }
}

// The pages this run owns (never the whole browser context: a borrowed host browser also holds other
// runs' views, and another run's refusal must not fail this one).
function runPages(ctx) {
  const t = ctx.tabs;
  if (!t) return [];
  return [...new Set([...(t.pages ? t.pages.values() : []), ...(t.bound || []), ...(t.pendingPages || [])])];
}

// EZ-32: a button pressed while the page is still waiting for the answer to what the last step started (a name being
// checked) is often ignored, and the step then waits out its whole result time for nothing. Before a step that cannot be
// done twice, give those requests a short time to be answered. Only requests to the page's own host that started
// moments ago count (a page's long-lived connection or another site's tracker never holds a step), and the wait ends at
// WAIT_FOR_PAGE_MS whatever is left: the step then runs as it always did.
const WAIT_FOR_PAGE_MS = 10000;
const WAIT_FOR_PAGE_RECENT_MS = 15000;
async function waitForPageToAnswer(ctx, page, step, i) {
  if (!isNonIdempotent(step)) return;
  const t0 = Date.now();
  while (pageStatus.pendingRequests(page, t0 - WAIT_FOR_PAGE_RECENT_MS) > 0 && Date.now() - t0 < WAIT_FOR_PAGE_MS) {
    if (ctx.cancelCheck && ctx.cancelCheck()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (Date.now() - t0 >= 300) appendRecoveryEvent({ event: "waited_for_page", slug: ctx.slug, step_index: i, waited_ms: Date.now() - t0 });
}

// Called at the start of every step: the run's background endpoints are learned from the steps that came before.
function noteBackground(ctx) {
  try {
    if (!ctx.ambient) ctx.ambient = evidence.ambientWatcher({ pagesOf: () => runPages(ctx) });
    ctx.ambient.refresh();
  } catch (_) { /* evidence, never a reason to fail a step */ }
}

async function openNotebook(ctx, page, baseline = null, fileName = null) {
  closeNotebook(ctx);
  try {
    ctx.notebook = await evidence.open({
      page, pagesOf: () => runPages(ctx), ...(baseline ? { baseline } : {}), ...(fileName ? { fileName } : {}),
      ...(ctx.ambient ? { ambientKeys: ctx.ambient.keys } : {}),
    });
    return ctx.notebook;
  } catch (_) {
    ctx.notebook = null; // the notebook is evidence, never a reason to fail a step: the gate reads the page alone
    return null;
  }
}

// Counts, once per notebook, an action that sent data to the app: a data-changing request that is not the page's own
// background traffic, or a form posted to this site. Read before the notebook stops listening.
function noteSentData(ctx, nb) {
  if (!nb || nb.sentCounted) return;
  try {
    const sent = nb.mutationStarted() || nb.entries().some((e) => e.rt === "document" && !["GET", "HEAD", "OPTIONS"].includes(e.m) && !e.xs);
    if (!sent) return;
    nb.sentCounted = true;
    ctx.sentDataCount = (ctx.sentDataCount || 0) + 1;
  } catch (_) { /* evidence, never a reason to fail a step */ }
}

function closeNotebook(ctx, only = null) {
  const nb = only || ctx.notebook;
  if (!nb) return;
  noteSentData(ctx, nb);
  try { nb.close(); } catch (_) { /* already closed */ }
  if (ctx.notebook === nb) ctx.notebook = null;
}

function stallAfterMs(step) {
  const t = step && step.validation && step.validation.effect && step.validation.effect.time;
  const s = t && Number(t.stall_after_s);
  return s > 0 ? Math.round(s * 1000) : 0;
}

// "Looked finished" is not "was accepted": after the plan's last acting step the page may be showing a refusal, a
// sign-in page or a robot check that the gate's own narrow reading does not see (LFB-017, LFB-018).
async function wallAfterStep(step, page, completion) {
  const before = completion.faultBefore;
  // A read that failed before the action leaves nothing to compare with. `undefined` is a re-check after a pause.
  if (before !== null && before !== EVAL_TIMED_OUT) {
    const after = await probeFaults(page);
    if (after) {
      const target = asObject(asObject(step.identity_bundle).fingerprint);
      let url = "";
      try { url = page.url(); } catch (_) { /* gone */ }
      const wall = wallAfter(before, after, {
        signInPath: SIGN_IN_PAGE_RE.test(pathOf(url)) && !SIGN_IN_PAGE_RE.test(pathOf(asObject(completion.baseline).url)),
        landedAsRecorded: landedAsRecorded(step, page),
        signsOut: /\b(log ?out|sign ?out)\b/i.test(`${target.inner_text || ""} ${target.aria_label || ""}`),
      });
      if (wall) return { kind: wall.kind, message: faultMessage(wall) };
    }
  }
  return !completion.robotBefore && await robotCheckShowing(page) ? { kind: "human_check", message: HUMAN_CHECK_MESSAGE } : null;
}

function stopOnWallAfter(ctx, state, step, i, preShot, wall) {
  if (!wall) return;
  ctx.tracker.emit("step_fail", { si: i, fc: `fault_${wall.kind}` });
  const cause = Object.assign(new Error(wall.message), { fault: true, faultKind: wall.kind, actionMayHaveTakenEffect: true });
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}

async function confirmCompletedInner(ctx, state, step, i, page, completion, preShot) {
  const full = proof.effectKind(step) === "upload" || step === ctx.lastActStep;
  const mode = full ? "full" : "short";
  const warn = (text) => { if (text && !state.warnings.includes(text)) state.warnings.push(text); };
  if (!completion.baseline) {
    // The page could not be read before the action, so nothing after it can be measured.
    if (!completion.attempted) return null;
    ctx.tracker.emit("completion", { si: i, mode, st: "cant_tell", waited: 0 });
    return { status: "cant_tell", reason: "no_baseline" };
  }
  const upload = proof.effectKind(step) === "upload";
  const v = await waitForCompletion(page, {
    baseline: completion.baseline,
    sinceMs: completion.sinceMs,
    mode,
    budgetMs: full ? COMPLETION_BUDGET_MS : COMPLETION_SHORT_MS,
    pendingBudgetMs: upload ? COMPLETION_BUDGET_MS : NETWORK_GRACE_MS,
    // An upload's bar is its work: only its own stall time may end the wait, never a fixed-number rule (EXEC-61).
    ...(upload ? { staticBarMs: 0 } : {}),
    startGraceMs: COMPLETION_START_GRACE_MS,
    // The step's own stall time, when the compiler wrote one: an indicator unchanged for that long is not work.
    ...(stallAfterMs(step) ? { stallMs: stallAfterMs(step) } : {}),
    notebook: completion.notebook || null,
    signals: appSignals(ctx, page),
    deadlineAt: ctx.deadlineAt,
    cancelCheck: ctx.cancelCheck,
    dialogQueue: ctx.dialogQueue,
  });
  ctx.tracker.emit("completion", { si: i, mode, st: v.status, waited: v.waitedMs, ...(v.still ? { still: 1 } : {}), ...(v.busyWhat ? { bw: v.busyWhat } : {}) });
  // Same facts on this computer: a 45 s wait after a Drive upload could not be explained from the local logs.
  appendRecoveryEvent({ event: "completion", mode, status: v.status, waited_ms: v.waitedMs, ...(v.reason ? { reason: v.reason } : {}),
    ...(v.still ? { still: true } : {}), ...(v.busyWhat ? { busy_what: v.busyWhat } : {}),
    ...(v.busyText ? { busy_text: String(v.busyText).slice(0, 120) } : {}) }); // page text: local log only, never the tracker
  // LFB-033: the page changed in a way that is more than new words (the state_changed rule; an error line is new words
  // too): something a person could see, even outside a status region. Not proof on its own; proveStep weighs it with the step's own checks.
  if (v.requestOnly && completion.sigBefore && changeProves(completion.sigBefore, await capturePreStepSignature(page).catch(() => null))) {
    v.pageMoved = true;
  }
  warn(v.warning);
  if (v.status === "handoff") {
    // A native alert no later step answers is the app speaking, not a popup to hand on: stop on it.
    if (v.reason === "native_dialog") failOnUnexpectedAlert(ctx, state, step, i, completion.nextStep, preShot);
    // A popup left open by the plan's final step has no next step to answer it: put it to the same
    // rules as any other unrecorded popup. Anywhere else the next step's own popup handling owns it.
    if (v.reason === "decision_popup" && step === ctx.lastStep) await popupLeftBehind(ctx, state, step, i, page, preShot);
    return v;
  }
  if (v.reason === "cancelled") {
    // Cancelled (or out of time) while waiting: stop here, not "Done". Same error the step loop throws.
    throw Object.assign(new Error("Execution cancelled"), { cancelled: true, completionGate: true });
  }
  const deadlineHit = v.status === "still_working" && v.reason === "deadline";
  // "You logged out" on the page this step was recorded landing on is what the step did, not a failure.
  if (v.status === "failed" && v.kind === "auth_expired" && landedAsRecorded(step, page)) return { ...v, status: "done" };
  if (full && v.status !== "failed" && v.status !== "handoff") stopOnWallAfter(ctx, state, step, i, preShot, await wallAfterStep(step, page, completion));
  if (v.status !== "failed" && v.status !== "timed_out" && !(deadlineHit && full)) return v;
  if (deadlineHit && full && !state.loopDepth && !state.forkDepth && !ctx.dryRun) {
    // The work is still going and this call is out of time. Pause instead of failing: the run ends "Submitted.", the
    // page stays parked, and a later call checks on it without doing anything again (a re-check, never a re-run).
    // Inside a loop or a conditional there is no cursor to resume from, so those still fail below.
    state.proof.steps.push({
      index: i,
      ...(step.source_step_key ? { source_step_key: step.source_step_key } : {}),
      intent: step.intent || null, verdict: "still_working", rung: null, required: "completed", checks: [],
    });
    ctx.tracker.emit("proof", { si: i, rung: null, v: "still_working", w: [] });
    throw Object.assign(new Error("proof_pause"), {
      proofPause: true, completionGate: true, stepIndex: i, step, page,
      evidence: v.evidence, openRequests: v.open || [],
      recheck: completion.baseline,
      proof: { steps: state.proof.steps.slice(), notes: state.proof.notes.slice() },
    });
  }
  ctx.tracker.emit("step_fail", { si: i, fc: v.status === "failed" ? "completion_failed" : "completion_timeout" });
  const cause = Object.assign(new Error(completionMessage(v)), {
    fault: true,
    faultKind: v.kind || "unfinished",
    actionMayHaveTakenEffect: true,
  });
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}

// ── Proof of Done ──────────────────────────────────────────────────────────────────────────────────
// What this step has actually proven, by the fixed rules in proof.js. The step already ran and passed
// its own check; this decides whether the run may call it proven. It only reads answers already
// collected (VERIFY, the completion gate): it never touches the page, never retries, never asks.

// One verify_result per step that carries assertions, on every path that verifies, pass or fail, so
// assertion decay is visible as a drift signal. `ct` counts checks that could not look.
function emitVerifyResult(ctx, i, verdict) {
  if (!verdict || !Array.isArray(verdict.results) || !verdict.results.length) return;
  ctx.tracker.emit("verify_result", {
    si: i,
    ok: verdict.pass,
    n: verdict.results.length,
    advFail: verdict.results.filter((r) => !r.ok && !r.required).length,
    ct: verdict.results.filter((r) => r.answer === "cant_tell").length,
  });
}

// What the completion gate found, as one check's answer. A popup the next step owns is "not yet", never
// a failure and never a pass.
function gateAnswer(gate) {
  if (!gate) return null;
  switch (gate.status) {
    // Quiet is not proof: a gate that ended only because a static indicator stopped changing never saw the work end.
    case "done": return gate.still ? "cant_tell" : "yes";
    case "no_sign": case "cant_tell": return "cant_tell";
    case "still_working": case "handoff": return "not_yet";
    default: return null;
  }
}

// A decision-looking panel that did not block the page and was still open when the plan's last acting step ended.
// Returns what to record about it, or null when the recording already saw it (its words are the step's own
// "the app says ..." witness): that one is a result, not a surprise. Never decides anything and never clicks.
function leftOpenRecord(effect, open) {
  if (!open) return null;
  const said = String([open.title, open.text].join(" ")).toLowerCase();
  const recorded = new Set();
  if (effect) {
    for (const c of effect.checks || []) if (c && c.probe && Array.isArray(c.probe.words)) c.probe.words.forEach((w) => recorded.add(String(w).toLowerCase()));
    const w = effect.words || {};
    for (const k of ["success", "progress"]) (w[k] || []).forEach((x) => recorded.add(String(x).toLowerCase()));
  }
  if ([...recorded].some((w) => w.length >= 4 && said.includes(w))) return null;
  return { title: open.title || "", buttons: fork.probeLabelsRaw(open).slice(0, 8), blocks: open.blocks === false ? false : null };
}

// The step's later-step check, unless a proven test run showed it dead: `step` (a later step uses the file this one
// makes) or `row_step` (a later step acts on the row this one made; counts only when the row was new).
function laterCheckOf(effect) {
  return asArray(effect && effect.checks).find((c) => c && c.id && c.probe && c.probe.type === "later_step"
    && (c.probe.step || c.probe.row_step) && !(c.calibrated === false && effectProbes.hasBasis(c))) || null;
}

// A step that cannot be undone and could not be confirmed may still be followed by the one step that proves it (owner
// decision 2026-11-29). Only when everything up to and including that step can be done without harm if this one failed:
// nothing in between is destructive, an upload, a send or delete, or a step that holds other steps; and the proving
// step itself, for a row, is as harmless. Top level only, someone watching, never in a dry run.
const HOLDS_STEPS = new Set(["for_each", "for_each_rows", "call_workflow", "outcome_fork", "wait_for_one_of", "agent_span", "handover"]);
function canWaitForLaterStep(ctx, state, step, i, check) {
  // The recorded file is saved by the very next step and nothing is pressed in between, so a scheduled run may look too.
  if (check.id === FILE_SAVED) return !ctx.dryRun && !state.proof.pending;
  if (ctx.dryRun || ctx.scheduled || state.loopDepth > 0 || state.forkDepth > 0 || state.proof.pending) return false;
  const steps = asArray(ctx.steps);
  if (steps[i] !== step) return false;
  const key = String(check.probe.step || check.probe.row_step);
  const at = steps.findIndex((s, n) => n > i && s && s.source_step_key === key);
  if (at < 0) return false;
  const harmless = (s) => !!s && proof.safeToRepeat(s) && s.consequence_unknown !== true && !HOLDS_STEPS.has(s.type)
    && !["send", "delete"].includes(proof.effectKind(s));
  if (!steps.slice(i + 1, at).every(harmless)) return false;
  // The file case: the proving step is the upload of what this step downloaded, which cannot happen without the file.
  return check.probe.row_step ? harmless(steps[at]) && !steps[at].on_missing : steps[at].destructive !== true;
}

// The step that saves the file step `i` made (PG-14): the recording saw the file come straight from it, with nothing but
// the new tab noted in between. A file that is really saved is the result itself. Null when it would prove nothing: a
// file or a tab was already waiting before the step acted, or the step cannot be undone. After several files only the
// last one counts, so two presses are never both proven by the first press's file. Top level only.
// shortcut: a file an EARLIER action started, arriving only after this click, still proves this click even if it did
// nothing; tie each file to the click that asked for it if that is ever met.
const FILE_SAVED = "file_saved";
function fileStepAfter(ctx, state, steps, i) {
  if (!proof.safeToRepeat(steps[i]) || steps[i].consequence_unknown === true || state.loopDepth > 0 || state.forkDepth > 0 || !Array.isArray(ctx.downloadQueue) || ctx.downloadQueue.length) return null;
  let n = i + 1;
  while (steps[n] && (steps[n].type === "tab_open" || steps[n].type === "popup")) n++;
  let last = null;
  for (; steps[n] && steps[n].type === "download_observed"; n++) last = steps[n];
  if (!last || !last.source_step_key) return null;
  const known = new Set(ctx.tabs.pages.values());
  const waiting = [...tabsNow(ctx.tabs).keys()].some((p) => !known.has(p));
  return openedInTab(last) && (waiting || ctx.tabs.pages.has(asObject(last.tab).id)) ? null : last;
}

// The tab step `i` opens, for reading its checks on (PG-01): the step after it is the recorded tab, opened by the site
// from this step's own tab. Null (the clicked page is read) when the step opens none or the tab did not come.
// `before` (tabsNow, taken before the step acted): a tab that was already there and shows the same thing proves nothing.
function openedTabOf(ctx, steps, i, before = null) {
  const next = asObject(steps[i + 1]);
  const tab = asObject(next.tab);
  const own = String(asObject(asObject(steps[i]).tab).id || "tab_0");
  if (next.type !== "tab_open" || tab.opened_by !== "site" || String(tab.opener_tab || "tab_0") !== own) return null;
  return async () => {
    const page = await resolveStepPage(ctx.tabs, next, { watch: ctx.watch, loadTimeoutMs: PAGE_LOAD_TIMEOUT_MS }).catch(() => null);
    return page && before && before.has(page) && before.get(page) === shownAnswer(page) ? null : page;
  };
}

// The goal of the workflow: the checks the person said are true once it has worked (assertion `goal`), read once more on
// the final page of the tab their step ran on, after the last step. Only reads: a miss is "couldn't confirm", never
// recovered and never repeated. Top-level steps only; a step this run skipped has no goal.
async function checkGoal(ctx, state, steps, pages, fallbackPage) {
  const skipped = new Set([...state.skippedByInput, ...state.dryRunSkipped].map((s) => s.index));
  for (let i = 0; i < steps.length; i++) {
    const goals = stepAssertions(asObject(steps[i])).filter((a) => a.goal === true);
    if (!goals.length || skipped.has(i)) continue;
    const own = pages[i];
    const page = own && !(typeof own.isClosed === "function" && own.isClosed()) ? own : fallbackPage;
    const asked = { ...steps[i], validation: { assertions: goals.map((a) => ({ ...a, required: true })) } };
    const verdict = await verifyStep(page, asked, state.inputs, null, ctx.dialogQueue, { openedTab: openedTabOf(ctx, steps, i) });
    appendRecoveryEvent({ event: "goal_check", slug: ctx.slug, step_index: i, ok: verdict.pass });
    if (verdict.pass) continue;
    const words = verdict.channel === "text_present" ? `the words "${interpolate(String(verdict.evidence), state.inputs)}" are not there`
      : verdict.channel === "url_pattern" ? "it is not at the address it should be" : "something that should be true is not";
    state.proof.stopped = { index: i };
    ctx.tracker.emit("step_fail", { si: i, fc: "couldnt_confirm" });
    const cause = Object.assign(
      new Error(`Every step ran, but at the end the page did not show that it worked: ${words}. Check it before running this again.`),
      { fault: true, faultKind: "unconfirmed", actionMayHaveTakenEffect: true },
    );
    throw Object.assign(stepFailure(steps[i], i, cause, null, state.warnings), {
      completionGate: true,
      couldntConfirm: true,
      proof: { steps: state.proof.steps.slice(), notes: state.proof.notes.slice() },
      ...(state.proof.items.length ? { items: state.proof.items.slice() } : {}),
    });
  }
}

// The run stops here: step `i` ran, and nothing confirmed it finished.
function unconfirmedStop(ctx, state, step, i, preShot, more = "") {
  state.proof.stopped = { index: i };
  ctx.tracker.emit("step_fail", { si: i, fc: "couldnt_confirm" });
  const cause = Object.assign(
    new Error(`${proof.unconfirmedNote(step, i)} It ran, but nothing confirmed it finished, so the run stopped instead of reporting success. `
      + `Check it before running this again.${more}`),
    { fault: true, faultKind: "unconfirmed", actionMayHaveTakenEffect: true },
  );
  return Object.assign(stepFailure(step, i, cause, preShot, state.warnings), {
    completionGate: true,
    couldntConfirm: true,
    proof: { steps: state.proof.steps.slice(), notes: state.proof.notes.slice() },
  });
}

// LFB-019/033: "a request alone" means nothing a person could see changed. The step's own check seeing its result, or
// the page visibly changing (when no own check said "not there"), is a visible change; the click is then judged as before.
// A box still holding what was typed (value_equals) says nothing about the click.
function requestOnlyWeak(gate, verify, { effect, hasReq, safe }) {
  if (!gate) return false;
  if (gate.quiet && !safe) return true;
  const own = verify && Array.isArray(verify.results) ? verify.results.filter((r) => r.type !== "value_equals") : [];
  const sawChange = own.some((r) => r.answer === "yes") || (!own.some((r) => r.answer === "no") && !!gate.pageMoved);
  return !!(gate.requestOnly && !sawChange && !effect && !hasReq && safe);
}

async function proveStep(ctx, state, step, i, { verify = null, gate = null, recovered = false, preShot = null, notebook = null, filesChosen = null, heldValue = false } = {}) {
  const hasReq = hasRequiredAssertion(step);
  const full = (proof.effectKind(step) === "upload" || step === ctx.lastActStep) && !!gate;
  // The step's own checklist (compiled from the recording) applies only when the gate ran: with the completion
  // gate off, or on a step it never gated, nothing here may be stricter than before.
  const effect = gate && step.validation && step.validation.effect && Array.isArray(step.validation.effect.checks)
    ? step.validation.effect : null;
  const checks = [{ rung: "performed", witness: "target", role: "support", answer: "yes" }];
  if (verify && Array.isArray(verify.results) && verify.results.length) {
    for (const r of verify.results) {
      checks.push({ rung: proof.assertionRung(r), witness: r.type === "value_equals" ? "target" : "renderer", role: "support", answer: r.answer || (r.ok ? "yes" : "no") });
    }
  } else if (verify) {
    checks.push({ rung: "accepted", witness: "renderer", role: "support", answer: verify.answer || "cant_tell" });
  } else if (recovered) {
    // Recovery re-verifies a required assertion before it reports success; without one nothing was read.
    checks.push({ rung: "accepted", witness: "renderer", role: "support", answer: hasReq ? "yes" : "cant_tell" });
  }
  // A quiet screen is not evidence for a step that cannot be undone: a click that did nothing leaves it just as quiet
  // (owner decision 2026-11-29). Steps that are safe to repeat keep the old reading.
  // A data request alone does not show that an ordinary click with no checks of its own finished (LFB-019).
  const weak = requestOnlyWeak(gate, verify, { effect, hasReq, safe: proof.safeToRepeat(step) });
  // Nor does a quiet screen after new words and no more: "Not saved" is quiet too (PG-45).
  const onlyALine = !!verify && asArray(verify.results).some((r) => r.onlyALine);
  const g = weak || (onlyALine && gate) ? "cant_tell" : gateAnswer(gate);
  if (g) checks.push({ rung: "completed", witness: "renderer", role: "support", answer: g });
  if (heldValue) checks.push({ rung: "completed", witness: "target", role: "support", answer: "yes" });
  // A file pick the page keeps for a later press is proven by the box holding the files, read back (handlers.js). It
  // starts no work, so no gate runs for it; the press that sends the files is gated like an upload.
  if (proof.effectKind(step) === "choose_files") {
    checks.push({ rung: "accepted", witness: "target", role: "support", answer: (filesChosen && filesChosen.answer) || "cant_tell" });
  }
  // Go and look: the one witness that asks the app afresh. It opens the same page in a separate tab and reads it, so it
  // runs only when the step carries that check and the check has not been shown to be dead on this site.
  let fresh = null;
  if (effect && notebook && effect.checks.some((c) => c && !(c.calibrated === false && effectProbes.hasBasis(c)) && c.probe && c.probe.type === "fresh_look")) {
    fresh = await freshLook({ page: notebook.page, registry: ctx.tabs, fileName: uploadFileName(step, state.inputs, ctx.steps), countBefore: notebook.nameCountBefore });
    ctx.tracker.emit("fresh_look", { si: i, a: fresh.answer });
  }
  // The checks that need time or a second page (url_stays, row_with_identity, value_equals), looked at only when asked for.
  const looks = effect && notebook
    ? await runLooks(effect, { notebook, steps: ctx.steps, inputs: state.inputs, registry: ctx.tabs, resolve: resolveStep })
    : null;
  const askEffect = () => {
    const onPage = state.prevPage || ctx.tabs && ctx.tabs.pages && ctx.tabs.pages.get("tab_0");
    return effectProbes.evaluateChecks(effect, { notebook, gate, filesChosen, fresh, looks, signals: appSignals(ctx, onPage),
      signedOut: !!onPage && landedAsRecorded(step, onPage) });
  };
  const effectAt = checks.length;
  if (effect) checks.push(...askEffect());

  const file = notebook && notebook.fileStep;
  if (file) checks.push({ id: FILE_SAVED, rung: "result_exists", witness: "filesystem", role: "support", answer: "cant_tell" });

  const required = proof.requiredRungFor(step, { full, hasRequiredAssertion: hasReq });
  // A raised quorum only counts when a proven test run raised it (a check carries its `calibration_basis`).
  const quorum = effect && effect.quorum
    ? { witnesses: effect.checks.some(effectProbes.hasBasis) ? effect.quorum.witnesses : 1, identityRequired: !!effect.quorum.identity_required }
    : undefined;
  const decide = () => {
    const v = proof.judge(checks, { requiredRung: required, quorum });
    // "Still working" waits for the next step to take over. After the plan's last step nothing does: the work was never
    // seen to finish (or its checks were never read), so it is "couldn't confirm", never a pass.
    return v.verdict === "still_working" && step === ctx.lastStep ? { verdict: "couldnt_confirm", rung: v.rung } : v;
  };
  let j = decide();
  const onUnverified = step.validation && step.validation.effect && step.validation.effect.on
    && String(step.validation.effect.on.unverified || "").startsWith("handover") ? "handover" : "fail";
  const nextMove = () => proof.nextMove(j.verdict, { idempotent: proof.safeToRepeat(step), attended: !ctx.scheduled, onUnverified });
  // About to stop because the words the recording saw are not there yet. The completion wait can end long before them: an
  // app that sends everything to one address (Salesforce) makes the save look like its own background traffic, so nothing
  // holds that wait. Keep looking; the action is never done again. A file the next step saves proves this one without it.
  if (j.verdict === "couldnt_confirm" && nextMove().do !== "continue" && !file && effect && notebook) {
    const t0 = Date.now();
    const looked = await watchForWords(effect, notebook, {
      looks,
      // Only the words and a failure are asked again, never what else the page does in these seconds.
      until: () => {
        askEffect().forEach((c, n) => { if (c.observed || c.role === "veto") checks[effectAt + n] = c; });
        j = decide();
        return j.verdict !== "couldnt_confirm";
      },
      stop: () => !!(ctx.cancelCheck && ctx.cancelCheck()) || !!(ctx.dialogQueue && ctx.dialogQueue.length)
        || !!(ctx.deadlineAt && Date.now() >= ctx.deadlineAt - DEADLINE_MARGIN_MS),
    });
    if (looked) appendRecoveryEvent({ event: "watched_for_words", waited_ms: Date.now() - t0, verdict: j.verdict });
    if (looked && j.verdict === "couldnt_confirm" && ctx.cancelCheck && ctx.cancelCheck()) {
      throw Object.assign(new Error("Execution cancelled"), { cancelled: true, completionGate: true });
    }
  }
  const move = nextMove();

  const leftOpen = leftOpenRecord(effect, gate && gate.leftOpen);
  if (leftOpen) {
    ctx.tracker.emit("left_open", { si: i, v: j.verdict });
    if (move.do === "continue") {
      state.warnings.push(`A panel ("${leftOpen.title || "untitled"}"${leftOpen.buttons.length ? `, buttons: ${leftOpen.buttons.join(", ")}` : ""}) `
        + "was still open when the run ended. It does not block the page and the step's result was confirmed, so the run was not stopped. Check it if it looks like a question.");
    }
  }
  // What the person is told proved it: the app's own words this step was seen to show (T-UX-24). Never typed data: the
  // compiler keeps none in a new_text check.
  const seen = effect && checks.filter((c) => c.answer === "yes" && c.id)
    .map((c) => effect.checks.find((e) => e.id === c.id))
    .find((e) => e && e.probe && e.probe.type === "new_text" && Array.isArray(e.probe.words));
  state.proof.steps.push({
    index: i,
    ...(seen ? { saw: seen.probe.words.join(" ") } : {}),
    ...(step.source_step_key ? { source_step_key: step.source_step_key } : {}),
    intent: step.intent || null,
    verdict: j.verdict,
    rung: j.rung,
    required,
    ...(leftOpen ? { left_open: leftOpen } : {}),
    ...(effect ? { effect_kind: effect.kind } : {}),
    checks: checks.map(({ id, rung, witness, role, answer }) => ({ ...(id ? { id } : {}), rung, witness, ...(role === "veto" ? { role } : {}), answer })),
  });
  ctx.tracker.emit("proof", {
    si: i, rung: j.rung, v: j.verdict,
    w: [...new Set(checks.filter((c) => c.answer === "yes").map((c) => c.witness))],
  });
  // The full verdict stays on this computer (RT-16): which check answered what, at which rung.
  appendRecoveryEvent({
    event: "proof", verdict: j.verdict, rung: j.rung, required, move: move.do,
    checks: checks.map(({ id, rung, witness, role, answer }) => ({ ...(id ? { id } : {}), rung, witness, ...(role === "veto" ? { role } : {}), answer })),
  });

  // A later step that needs what this one made can still prove it once it has run (resolveLaterProofs).
  let later = laterCheckOf(effect);
  if (later && later.probe.row_step && !(notebook && notebook.rowWasAbsent)) later = null;
  if (file) later = { id: FILE_SAVED, probe: { type: "later_step", step: file.source_step_key } };
  const holdFor = (note) => state.proof.later.push({
    at: state.proof.steps.length - 1, key: String(later.probe.step || later.probe.row_step), checkId: later.id, note, checks, required, quorum,
  });
  if (move.do === "continue") {
    if (move.note) {
      const note = proof.unconfirmedNote(step, i);
      state.proof.notes.push(note);
      if (later) holdFor(note);
    }
    return;
  }
  if (move.do === "wait") {
    // The next step's own checks (or a popup it owns) take over. If none of the later steps' checks confirms anything,
    // the run says "please check" for this one (resolveLaterProofs; owner decision 2026-11-21, BUILD-106 (2)).
    (state.proof.waits = state.proof.waits || []).push({ at: state.proof.steps.length - 1, note: proof.unconfirmedNote(step, i) });
    if (file) holdFor(proof.unconfirmedNote(step, i));
    return;
  }
  if (String(j.verdict).startsWith("failed_")) {
    // A failure signal in the step's own checklist (an error or refusal the app showed, a reply that said no): an
    // ordinary failure, not "couldn't confirm". The action already happened, so it never enters recovery.
    ctx.tracker.emit("step_fail", { si: i, fc: "proof_failed" });
    const cause = Object.assign(new Error(`This step didn't finish: ${j.reason || "the app reported a problem"}.`), {
      fault: true, faultKind: "action_failed", actionMayHaveTakenEffect: true,
    });
    throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
  }
  // Not stopped yet when one later step can still prove it: runPlan runs on to that step only, and anything but its
  // success ends the run on THIS step (unconfirmedStop). Nothing is ever repeated.
  if (j.verdict === "couldnt_confirm" && later && canWaitForLaterStep(ctx, state, step, i, later)) {
    state.proof.pending = { step, index: i, preShot, key: String(later.probe.step || later.probe.row_step), at: state.proof.steps.length - 1 };
    holdFor(proof.unconfirmedNote(step, i));
    return;
  }
  // Anything else fails closed. Today only "couldn't confirm" on a step that is not safe to do twice
  // (an upload, a destructive step) or on a run nobody is watching gets here.
  throw unconfirmedStop(ctx, state, step, i, preShot);
}

// Called after each top-level step that passed while a step waits to be proven: settle it as soon as its proving step
// has run, and stop the run if that did not prove it.
function settlePending(ctx, state, ran) {
  const p = state.proof.pending;
  if (!p || !ran.has(p.key)) return;
  resolveLaterProofs(state, ran, { final: false });
  state.proof.pending = null;
  if (state.proof.steps[p.at].verdict !== "proven") throw unconfirmedStop(ctx, state, p.step, p.index, p.preShot);
}

// A step the run could not confirm (and may safely repeat) can still be proven afterwards by a later step that only works
// if it succeeded (a download whose file a later step uploads). Called once the plan has run to its end: `ran` holds the
// keys of the steps that really executed and passed (never a step a dry run or an input condition skipped). The step is
// judged again by the same rules with that one answer changed to "yes" (so its quorum and the recording's expected
// results still apply); only when that makes it proven is the "I couldn't confirm" note withdrawn.
function resolveLaterProofs(state, ran, { final = true } = {}) {
  const kept = [];
  for (const p of state.proof.later) {
    const entry = state.proof.steps[p.at];
    const check = p.checks && p.checks.find((c) => c.id === p.checkId);
    if (!entry || !check || !ran.has(p.key)) { kept.push(p); continue; }
    check.answer = "yes";
    const j = proof.judge(p.checks, { requiredRung: p.required, quorum: p.quorum });
    if (j.verdict !== "proven") { check.answer = "cant_tell"; continue; }
    const row = entry.checks.find((c) => c.id === p.checkId);
    if (row) row.answer = "yes";
    entry.verdict = j.verdict;
    entry.rung = j.rung;
    const at = state.proof.notes.indexOf(p.note);
    if (at >= 0) state.proof.notes.splice(at, 1);
  }
  state.proof.later = kept;
  if (!final) return; // the "still working" hand-overs are judged once, when the plan has ended
  // A "still working" step handed over to the next one is confirmed only by a later step proven by a check that said
  // yes to more than "it ran" (a recorded popup's answer, the result showing). Otherwise: "please check" for it.
  const confirms = (s) => s.verdict === "proven" && s.checks.some((c) => c.answer === "yes" && c.rung !== "performed" && c.role !== "veto");
  for (const w of state.proof.waits || []) {
    if (!state.proof.steps.slice(w.at).some(confirms)) state.proof.notes.push(w.note);
  }
  state.proof.waits = [];
}

// Before a run stops on a popup nothing answers, the pointer is taken off the page ONCE and the page is looked at again.
// Only a surface that is gone after that is excused (a hover card closes when its hover ends); a real question stays, and
// a native dialog or an unreadable page is never excused. Moving the pointer clicks, types and answers nothing. The
// outcome is the measured disappearance itself, never a guess from words or from who put the pointer there.
const PARK_RECHECK_MS = 400;
async function parkAndRecheck(page, ctx, blocking) {
  if (!blocking || blocking.native) return blocking;
  try {
    const spot = await evalOn(page, pageScripts.neutralPoint, undefined, 2000);
    if (!spot || spot === EVAL_TIMED_OUT || !page.mouse || typeof page.mouse.move !== "function") return blocking;
    await page.mouse.move(spot.x, spot.y);
    await new Promise((resolve) => setTimeout(resolve, PARK_RECHECK_MS));
  } catch (_) { return blocking; }
  return observeDialog(page, ctx);
}

// The plan's final step ended with a popup that asks a question and nothing is left to answer it.
// Never answered on anyone's behalf: it goes through the same rules as an unrecorded popup anywhere
// else (put to the MCP client when allowed, otherwise the run stops), and the run is not "Done".
async function popupLeftBehind(ctx, state, step, i, page, preShot) {
  let blocking = await observeDialog(page, ctx);
  if (!blocking || !fork.isBlockingDecision(blocking)) return;
  const after = await parkAndRecheck(page, ctx, blocking);
  if (!after || !fork.isBlockingDecision(after)) {
    // It closed when the pointer moved away, so a hover opened it, not the step. It is not a question for anyone.
    const msg = `A panel ("${blocking.title || "untitled"}") opened where the pointer was resting and closed when the pointer moved away, so it was not treated as a question.`;
    if (!state.warnings.includes(msg)) state.warnings.push(msg);
    return;
  }
  blocking = after;
  try {
    if (await applySavedPopup(ctx, state, step, i, page)) return;
    await askAboutBlockingPopup(ctx, state, step, page, i, { leftBehind: true });
  } catch (e) {
    if (e && typeof e === "object") e.completionGate = true; // the action already ran: never recover into a re-run
    throw e;
  }
  const title = blocking.title || "a popup";
  ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
  const cause = Object.assign(
    new Error(`Needs a decision: ${title}. The last step ended with a popup asking a question that this workflow doesn't answer, `
      + "so the run stopped instead of reporting success. Tell Conxa in the chat how this popup should be handled."),
    {
      forkDecisionNeeded: true, actionMayHaveTakenEffect: true,
      leftOpenSurface: { title: blocking.title || "", buttons: fork.probeLabelsRaw(blocking).slice(0, 8), blocks: blocking.blocks === false ? false : (blocking.blocks === true ? true : null) },
    },
  );
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}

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

// One hand-over wait for both places that ask a person (the hand-over step and on_missing "ask"): arm,
// then wait for the person's signal, Stop, or the in-call window, whichever comes first. Returns
// { winner } when the person signalled (listeners already closed) or { armed } when the window ran out
// and the caller may park it. Stop closes the listeners and throws `cancelled`. A wait that cannot be
// parked (inside a repeated or conditional step, which has no single row to resume at, or in Studio's
// test, which waits inside the call instead) ends the run in plain words rather than leaving a park.
async function waitForPerson(ctx, state, step, i, page) {
  const armed = await handover.arm(ctx.context, page, step, ctx.runCtx && ctx.runCtx.runId, ctx);
  // The app hears of it now, not when this wait is over two minutes later (PG-47). A hand-over step said so as it started.
  const top = state.stepPath[0];
  if (step.waitFor && ctx.onPhase) ctx.onPhase(`step_${top}_handover_start`, { step: top, waiting: step.waitFor });
  let timer;
  let poll;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), handover.HANDOVER_INCALL_MS); });
  const stopped = new Promise((_, reject) => {
    if (!ctx.cancelCheck) return;
    poll = setInterval(() => {
      if (ctx.cancelCheck()) reject(Object.assign(new Error("Execution cancelled"), { cancelled: true }));
    }, 100);
  });
  stopped.catch(() => {});
  let winner;
  try {
    winner = await Promise.race([armed.signal, timeout, stopped]);
  } catch (e) {
    await armed.disarm();
    throw e;
  } finally {
    clearTimeout(timer);
    clearInterval(poll);
  }
  if (winner) {
    await armed.disarm();
    if (step.waitFor && ctx.onStep) ctx.onStep(top, { path: [top] }); // the step's own line again
    if (armed.notKept()) state.warnings.push(armed.notKept());
    return { winner, didStep: armed.didStep() };
  }
  const nested = state.loopDepth > 0 || state.forkDepth > 0;
  if (!nested && !handover.noPark()) return { armed };
  await armed.disarm();
  ctx.tracker.emit("step_fail", { si: i, fc: "handover_timeout" });
  const secs = Math.max(1, Math.round(handover.HANDOVER_INCALL_MS / 1000));
  throw stepFailure(step, i, Object.assign(new Error(
    `Nobody pressed Done within ${secs >= 120 ? `${Math.round(secs / 60)} minutes` : `${secs} seconds`}, so the run stopped at this step. Nothing after it ran.` +
    (nested ? " A hand-over inside a repeated or conditional step can't wait longer." : "")
  ), { handoverFailed: true, handoverTimedOut: true }), null, state.warnings);
}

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

// Near-match picks (choice.js) are not allowed once a step that cannot be undone lies ahead.
// `state.irreversibleAfter` holds, for each step being run from the outside in, whether a step that cannot be undone
// follows it at its own level; every entry but the last is a loop, option or called workflow this step sits inside.
function markPick(steps, i, state) {
  if (!steps[i]) return;
  const outer = state && Array.isArray(state.irreversibleAfter) ? state.irreversibleAfter.slice(0, -1) : [];
  steps[i]._strict_pick = steps.slice(i).some((s) => s && s.destructive === true) || outer.some(Boolean);
}

// A near pick is said out loud in the run's result.
function takePickNote(state, step, i) {
  if (step._pick_note && !state.warnings.includes(step._pick_note)) state.warnings.push(step._pick_note);
  delete step._pick_note;
  // Said once, however many steps use the same renamed element (T-UX-55).
  const note = step._element_note;
  if (note && !state.warnings.some((w) => w.endsWith(note))) state.warnings.push(`Step ${i + 1}: ${note}`);
  delete step._element_note;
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

// Keys the runtime itself binds for downloads. A called workflow can download a file and a later step
// of the caller can upload it, so these cross the call boundary in both directions; nothing else does.
const DOWNLOAD_INPUT_KEY_RE = /^(downloaded_file|__downloadCount)/;

// "Call another workflow": runs a callee's steps in a scope of their own. The callee sees only the
// inputs the call hands it (plus declared defaults and this run's download bindings), never the
// caller's other values; the caller gets back only the results the call asks for. state.inputs is
// emptied and refilled in place -- other code holds that same object -- and restored in `finally`.
//
// A failure inside the callee is final: it is reported without a step number the caller could resume
// from (a resume would re-run the whole call, repeating work that already happened), and it never
// reaches the agent-recovery round trip, which addresses top-level steps only. Tier A recovery of
// each callee step still runs, inside executeOneStep. A destructive-step guard pause fails closed for
// the same reason it does inside a loop (loopDepth is raised for the duration).
async function runCallWorkflowStep(ctx, state, step, page, i) {
  const call = step.call && typeof step.call === "object" ? step.call : {};
  const slug = String(call.skill || "");
  const stop = (message) => {
    ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
    throw stepFailure(step, i, Object.assign(new Error(message), { badInput: true }), null, state.warnings);
  };
  const info = ctx.callees ? ctx.callees[slug] : null;
  if (!info) stop(`The workflow "${slug}" was not loaded for this run.`);
  const stack = ctx.callStack || [];
  if (stack.includes(slug) || stack.length >= MAX_CALL_DEPTH) stop(`The workflow "${slug}" cannot be called from here (it would call itself, or go too many levels deep).`);

  const handed = {};
  for (const f of info.declaredInputs) {
    if (f && f.name && f.default !== undefined && f.default !== null && f.default !== "") handed[f.name] = f.default;
  }
  for (const [name, value] of Object.entries(call.inputs && typeof call.inputs === "object" ? call.inputs : {})) {
    handed[name] = interpolate(String(value), state.inputs);
  }
  const missing = ((info.entry.manifest && info.entry.manifest.inputs_required) || [])
    .filter((n) => handed[n] === undefined || handed[n] === null || String(handed[n]).trim() === "");
  if (missing.length) stop(`The workflow "${slug}" needs ${missing.join(", ")}, but the value is empty.`);

  const saved = { ...state.inputs };
  const carried = {};
  for (const k of Object.keys(state.inputs)) if (DOWNLOAD_INPUT_KEY_RE.test(k)) carried[k] = state.inputs[k];
  for (const k of Object.keys(state.inputs)) delete state.inputs[k];
  Object.assign(state.inputs, carried, handed);

  const subCtx = { ...ctx, slug: `${ctx.slug}>${slug}`, callStack: [...stack, slug], onStep: undefined };
  const results = {};
  const carriedBack = {};
  state.loopDepth = (state.loopDepth || 0) + 1;
  ctx.tracker.emit("call_start", { si: i, n: info.steps.length });
  try {
    for (let j = 0; j < info.steps.length; j++) await executeOneStep(subCtx, state, info.steps, j);
    for (const [from, as] of Object.entries(call.outputs && typeof call.outputs === "object" ? call.outputs : {})) {
      if (state.inputs[from] !== undefined) results[String(as)] = state.inputs[from];
      else state.warnings.push(`The workflow "${slug}" did not produce "${from}", so "${as}" was not set.`);
    }
    for (const k of Object.keys(state.inputs)) if (DOWNLOAD_INPUT_KEY_RE.test(k)) carriedBack[k] = state.inputs[k];
    ctx.tracker.emit("call_done", { si: i });
  } catch (err) {
    if (err && !err.cancelled) {
      err.message = `In the called workflow "${slug}": ${err.message}`;
      delete err.failedAt;
      err.calledWorkflow = slug;
    }
    throw err;
  } finally {
    state.loopDepth -= 1;
    for (const k of Object.keys(state.inputs)) delete state.inputs[k];
    Object.assign(state.inputs, saved);
  }
  Object.assign(state.inputs, carriedBack, results);
}

// EXEC-38 — "for each row matching X, do steps A-C." Snapshots the row list ONCE (see
// enumerateRows), then runs the body through executeOneStep per row — the same tab resolution,
// GATE/VERIFY, settle-retry, recovery cascade, and dry-run destructive-skip every top-level step
// gets, not the best-effort/no-recovery path other branch primitives (if_present/try_dismiss/
// wait_for_one_of) use, because a loop body doing real work needs the real thing. Body steps
// carry an `entity_binding.identifier` of `{{<as>_id}}` (author-set), so the existing entityRoots
// narrowing — "exactly one match or fail closed" — does all the per-row scoping; there is no new
// resolution logic here beyond the enumeration itself.
//
// Two mutually exclusive row sources: `rows.container_selector` (a live DOM scan via
// enumerateRows) or `items` (a named runtime input, split on commas via splitListInput) — a
// loop over "the rows on this page" vs. a loop over "the files/values the caller named". The
// compiler/patch_gate enforce exactly one is set; everything past enumeration (cap, save/
// restore, on_row_error, dry-run, recovery, telemetry) is identical for both.
//
// ponytail: onStep/telemetry `si` values inside the loop body are body-LOCAL indices (0..N),
// not composite paths into the outer step list — a body step's progress/telemetry can collide
// in number with a top-level step's. Upgrade to composite indices ("5.2.1") only if a real
// caller needs to disambiguate; for a first cut this is cosmetic, not a correctness issue.
async function runForEachStep(ctx, state, step, page, i) {
  const spec = (step.rows && typeof step.rows === "object") ? step.rows : {};
  const asName = String(step.as || "row").trim() || "row";
  const bodySteps = Array.isArray(step.steps) ? step.steps : [];

  // "A loop step without a cap fails at load" — refuse rather than guess a default. An
  // unbounded loop combined with an irreversible action is exactly how automation software
  // damages a customer's database (PROD-3-DRYRUN's own rationale, restated for iteration).
  const declaredCap = Number(step.max_iterations);
  if (!Number.isInteger(declaredCap) || declaredCap <= 0) {
    const capErr = Object.assign(
      new Error("for_each step has no max_iterations — refusing to run an uncapped loop"),
      { badInput: true },
    );
    ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
    throw stepFailure(step, i, capErr, null, state.warnings);
  }
  const cap = Math.min(declaredCap, MAX_LOOP_ITERATIONS);
  const onRowError = step.on_row_error === "continue" ? "continue" : "stop";

  // EXEC-38 items source: a loop driven by a named runtime input (comma-separated text) instead
  // of a DOM row scan — no live page to enumerate, so no container/entity-binding scoping
  // applies to the body (entityRoots already no-ops when a body step carries none).
  // A rows loop (`items_rows`): the named input is a table, one object per row, with the declared `columns`.
  // Row ids are positions (a table may repeat a value, and a resumed run must find the same row again).
  let tableRows = null;
  if (step.items_rows) {
    try {
      tableRows = readTableRows(state.inputs[step.items_rows], step.columns, cap);
    } catch (tableErr) {
      ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
      throw stepFailure(step, i, Object.assign(tableErr, { badInput: true }), null, state.warnings);
    }
  }
  const rowIds = tableRows
    ? tableRows.map((_, n) => String(n))
    : step.items
      ? splitListInput(state.inputs[step.items], cap)
      : await enumerateRows(page, spec, cap);
  ctx.tracker.emit("for_each_start", { si: i, total: rowIds.length, cap });

  // Save/restore around the WHOLE loop, not per-iteration — every iteration sets these fresh
  // before its body runs, so there is nothing to restore in between; only a later top-level step
  // (or an outer for_each, if one ever wraps another) must not see loop-local state leak out.
  const idKey = `${asName}_id`;
  const idxKey = `${asName}_index`;
  const hadId = Object.prototype.hasOwnProperty.call(state.inputs, idKey);
  const hadIdx = Object.prototype.hasOwnProperty.call(state.inputs, idxKey);
  const prevId = state.inputs[idKey];
  const prevIdx = state.inputs[idxKey];
  // `row.<column>` names a rows loop binds: remembered and restored the same way as the two above.
  const colKeys = tableRows ? step.columns.map((c) => `${asName}.${c}`) : [];
  const prevCols = colKeys.map((k) => [k, Object.prototype.hasOwnProperty.call(state.inputs, k), state.inputs[k]]);

  let processed = 0;
  let failed = 0;
  // An extract in the body overwrites one input per row; keep every row's value, in row order, and
  // hand the caller the list once the loop is done (a failed/skipped row contributes nothing).
  const bodyOutputs = declaredOutputNames(bodySteps);
  const perRow = Object.fromEntries(bodyOutputs.map((n) => [n, []]));

  // Resuming a guard pause that happened inside this loop: continue AT the paused row and body step.
  // The row is found by its id, not its position, because rows the run already deleted are gone.
  let startIdx = 0;
  let startBody = 0;
  const resume = ctx.resumeLoop && ctx.resumeLoop.stepIndex === i ? ctx.resumeLoop : null;
  if (resume) {
    ctx.resumeLoop = null;
    startIdx = rowIds.indexOf(resume.rowId);
    if (startIdx < 0) {
      ctx.tracker.emit("step_fail", { si: i, fc: "loop_row_missing" });
      throw stepFailure(step, i, new Error(
        "The test paused on a row that is no longer on the page, so it can't continue where it stopped. Run the test again."
      ), null, state.warnings);
    }
    startBody = Number(resume.bodyIndex) || 0;
    for (const n of bodyOutputs) perRow[n] = Array.isArray(resume.perRow && resume.perRow[n]) ? [...resume.perRow[n]] : [];
  }

  // What happened to each item (proof.itemsText). Rows done before a resumed pause are carried with the cursor.
  const labelOf = (idx) => String(tableRows ? tableRows[idx][step.columns[0]] : rowIds[idx]).replace(/\s+/g, " ").trim().slice(0, 80);
  const items = rowIds.map((_, idx) => ({ item: labelOf(idx), status: "not_started" }));
  if (resume && Array.isArray(resume.items)) resume.items.forEach((x, idx) => { if (items[idx] && idx < startIdx) items[idx].status = x.status; });
  // The report for the result, and the input value that would run only what nothing was done for. A list read off the
  // page has no input to hand back.
  const report = () => {
    const rest = items.map((x, idx) => (x.status === "failed" || x.status === "not_started" ? idx : -1)).filter((n) => n >= 0);
    const name = step.items_rows || step.items || null;
    const value = tableRows ? rest.map((n) => tableRows[n]) : rest.map((n) => rowIds[n]).join(", ");
    return { step: i, items: items.map((x) => ({ ...x })), redo: name && rest.length ? { [name]: value } : null };
  };
  const unproven = () => state.proof.notes.length + (state.proof.waits || []).length + state.proof.items.length;

  const tabsBefore = tabsNow(ctx.tabs);
  state.loopDepth = (state.loopDepth || 0) + 1; // RT-9: a pause inside the body carries state.loopCursor
  try {
    for (let idx = startIdx; idx < rowIds.length; idx++) {
      const before = { unproven: unproven(), sent: ctx.sentDataCount || 0, gone: state.skippedByInput.filter((s) => s.input === "record not on the page").length };
      const resumingRow = idx === startIdx && !!resume;
      if (idx > startIdx) freshTabs(ctx.tabs, tabsBefore, bodySteps);
      state.inputs[idKey] = tableRows ? tableRows[idx][step.columns[0]] : rowIds[idx];
      state.inputs[idxKey] = idx;
      if (tableRows) for (const c of step.columns) state.inputs[`${asName}.${c}`] = tableRows[idx][c];
      if (!resumingRow) for (const n of bodyOutputs) delete state.inputs[n];
      try {
        for (let j = resumingRow ? startBody : 0; j < bodySteps.length; j++) {
          state.loopCursor = { stepIndex: i, rowId: rowIds[idx], bodyIndex: j };
          await executeOneStep(ctx, state, bodySteps, j);
        }
        for (const n of bodyOutputs) if (state.inputs[n] !== undefined) perRow[n].push(state.inputs[n]);
        processed++;
        items[idx].status = state.skippedByInput.filter((s) => s.input === "record not on the page").length > before.gone
          ? "skipped" : unproven() > before.unproven ? "not_confirmed" : "done";
      } catch (bodyErr) {
        // Cancellation and a stopped hand-over are never row-level failures — they must always
        // propagate immediately regardless of on_row_error. A hand-over inside the body that outlasts
        // the in-call wait stops the run (waitForPerson): a pause here would lose the row cursor.
        if (bodyErr && bodyErr.guardPause && bodyErr.loop) {
          bodyErr.loop.perRow = JSON.parse(JSON.stringify(perRow));
          bodyErr.loop.items = items.map((x) => ({ ...x }));
          throw bodyErr;
        }
        if (bodyErr && (bodyErr.cancelled || bodyErr.handoverPause || bodyErr.handoverFailed)) throw bodyErr;
        failed++;
        // "failed" only when nothing says the app got anything for this item: otherwise it may have happened.
        items[idx].status = bodyErr.couldntConfirm || bodyErr.actionMayHaveTakenEffect || bodyErr.mayHaveActed
          || (ctx.sentDataCount || 0) > before.sent ? "not_confirmed" : "failed";
        ctx.tracker.emit("for_each_row_fail", { si: i, row_index: idx, continued: onRowError === "continue" });
        if (onRowError !== "continue") {
          // Stopped with earlier items proven: that is partly done, not a plain failure. Running the whole list again
          // would repeat what worked, so no recovery round or resume is offered (failure_response.js, server.js).
          if (!ctx.dryRun && proof.itemsVerdict(items) === "partly") {
            state.proof.items.push(report());
            bodyErr.partlyDone = true;
          }
          throw bodyErr;
        }
      }
    }
  } finally {
    state.loopDepth -= 1;
    state.loopCursor = null;
    if (hadId) state.inputs[idKey] = prevId; else delete state.inputs[idKey];
    if (hadIdx) state.inputs[idxKey] = prevIdx; else delete state.inputs[idxKey];
    for (const [k, had, val] of prevCols) { if (had) state.inputs[k] = val; else delete state.inputs[k]; }
  }
  for (const n of bodyOutputs) {
    if (perRow[n].length) state.inputs[n] = perRow[n]; else delete state.inputs[n];
  }

  // Reached only when the loop did NOT throw out of the try above — either every row succeeded,
  // or on_row_error absorbed some failures ("stop" mode already exited via the propagated throw
  // before this line runs). `processed`/`failed` were already tracker-only telemetry
  // (for_each_done below) that never reached the run's own result — a "continue" loop with rows
  // skipped, or an empty items list, could complete and report plain success with nothing (or
  // less than everything) actually done. Pushing into state.warnings surfaces it in the same
  // "Warning:\n..." block the final result text already appends (server.js's _allWarnings).
  if (rowIds.length === 0) {
    state.warnings.push(`Loop at step ${i + 1} found no items to process — "${step.items_rows || step.items || "rows"}" was empty.`);
  } else if (failed > 0) {
    state.warnings.push(`Loop at step ${i + 1}: ${failed} of ${rowIds.length} item(s) failed and were skipped (on_row_error: continue).`);
  }
  const verdict = ctx.dryRun ? null : proof.itemsVerdict(items);
  if (verdict) {
    state.proof.items.push(report());
    if (verdict === "partly") state.proof.partly = true;
    else state.proof.nothingProven = true;
  }

  ctx.tracker.emit("for_each_done", { si: i, processed, failed, total: rowIds.length });
}

function safePageUrl(page) {
  try { return page.url(); } catch (_) { return ""; }
}

// Tell the fleet's app map about a decision popup this run could not place, scrubbed down to its
// shape (scrub.js). Telemetry only: never read back by the run, never fails it.
function emitAppObs(tracker, si, url, title, labels, known) {
  try {
    const surface = fork.classifySurface({ title, controls: (Array.isArray(labels) ? labels : []).map((name) => ({ name })) });
    const obs = appKnowledge.observation(url, { title, labels, known, surface });
    if (obs) tracker.emit("app_obs", { si, ...obs });
  } catch (_) { /* advisory */ }
}

// What dialog is showing right now. A native alert/confirm/prompt blocks the page's JS thread
// (page.evaluate would just time out), so the queued Playwright Dialog is checked first; a DOM
// dialog comes from page_scripts.dialogProbe. Never throws: an unreadable page reads as "nothing
// open", and the fork then falls through to its clean path.
async function observeDialog(page, ctx) {
  const queued = ctx && Array.isArray(ctx.dialogQueue) ? ctx.dialogQueue[0] : null;
  if (queued) {
    const type = typeof queued.type === "function" ? queued.type() : "";
    const message = typeof queued.message === "function" ? queued.message() : "";
    const controls = [{ tag: "button", role: "button", name: "OK", text: "OK" }];
    if (type === "confirm" || type === "prompt") controls.push({ tag: "button", role: "button", name: "Cancel", text: "Cancel" });
    return { native: true, title: type, text: String(message || ""), controls };
  }
  try {
    const probe = await evalOn(page, pageScripts.dialogProbe, true);
    return probe && probe !== EVAL_TIMED_OUT ? printed(probe) : null;
  } catch (_) {
    return null;
  }
}

// BUILD-106 (1), owner rule 2026-11-21: a native OK/Cancel box (confirm/prompt) that no step of this workflow answers
// is always put to the MCP client; the runtime never presses either button itself. Its words go to the client as they
// are, never read for meaning. Never asked in a dry, loop, destructive or scheduled run, or when nobody can be asked:
// those keep today's fail-closed path. The box opened from this step's action, so the action already ran (`acted`).
function mayAskAboutBox(ctx, state, step, owner) {
  return !!ctx.answerPopups && !ctx.scheduled && !ctx.dryRun && step.destructive !== true
    && !(state.loopDepth > 0 || state.forkDepth > 0 || (owner && POPUP_OWNERS.has(owner.type)));
}

// Swaps the page's confirm() for the refusing one (page_scripts.armBoxShim) in every frame, or puts it back. A page that
// navigated lost it, so it is set again on every step; one that cannot be reached keeps the browser's own box.
async function setBoxShim(page, on, state, answer) {
  if (!on && !state.boxShim) return;
  state.boxShim = on;
  const fn = on ? pageScripts.armBoxShim : pageScripts.disarmBoxShim;
  await Promise.all(page.frames().map((f) => evalOn(f, fn, answer, 1500).catch(() => null)));
}

async function takeShimBoxes(page) {
  const all = await Promise.all(page.frames().map((f) => evalOn(f, pageScripts.takeBoxes, undefined, 1500).catch(() => null)));
  return all.flatMap((b) => (Array.isArray(b) ? b : []));
}

async function askAboutNativeQuestion(ctx, state, step, i, page, owner, queuedBefore, baseline = null) {
  // Only a box THIS step's action opened: one already open before it was left by a step that may not ask (a
  // destructive one), and asking here would get round that rule.
  if (queuedBefore > 0 || !mayAskAboutBox(ctx, state, step, owner)) return;
  if (ctx.hostOwned) {
    const boxes = await takeShimBoxes(page);
    if (boxes.length) {
      const probe = { native: true, shim: true, title: "confirm", text: String(boxes[0]), controls: [{ tag: "button", role: "button", name: "OK", text: "OK" }, { tag: "button", role: "button", name: "Cancel", text: "Cancel" }] };
      try {
        agentPopupPause(ctx, state, step, page, i, probe, { acted: true, baseline });
      } catch (e) {
        if (e && typeof e === "object") e.completionGate = true; // the action already ran: never recover into a re-run
        throw e;
      }
    }
  }
  const d = Array.isArray(ctx.dialogQueue) ? ctx.dialogQueue[0] : null;
  const type = d && typeof d.type === "function" ? d.type() : "";
  if (type !== "confirm" && type !== "prompt") return;
  try {
    agentPopupPause(ctx, state, step, page, i, await observeDialog(page, ctx), { acted: true, baseline });
  } catch (e) {
    if (e && typeof e === "object") e.completionGate = true; // the action already ran: never recover into a re-run
    throw e;
  }
}

// Closes every OK/Cancel box still waiting with Cancel, never OK. Only on the way out of a run that ends anyway (a
// stop, an answer that cannot be used, a wait nobody answered), so failure evidence never waits on an open box.
function dismissNativeQuestions(queue) {
  const done = [];
  if (!Array.isArray(queue)) return Promise.all(done);
  for (let k = queue.length - 1; k >= 0; k--) {
    const d = queue[k];
    const type = d && typeof d.type === "function" ? d.type() : "";
    if (type !== "confirm" && type !== "prompt") continue;
    queue.splice(k, 1);
    done.push(Promise.resolve().then(() => d.dismiss()).catch(() => {})); // already closed
  }
  return Promise.all(done);
}

// BUILD-110 (1): "the box still holds what was typed". The compiler lists, on a step that sends a form, the boxes typed
// on its page since the last send (handler_hints.recheck_typed: step keys). Right after the run types into one, the
// page notes what the box showed; just before the send each box is compared in the page. A box that changed stops the
// run: it is never typed again. `resolve` is the run's own element finder (injected by tests).
async function noteTypedBox(ctx, state, step, page, resolve = resolveStep) {
  const key = step && step.source_step_key;
  if (!key || !ctx.typedRechecks || !ctx.typedRechecks.has(key) || (step.type !== "fill" && step.type !== "type")) return;
  (state.typedBoxes = state.typedBoxes || new Map()).set(key, { step, typed: interpolate(String(step.value ?? ""), state.inputs) });
  try {
    await evalOn(await resolve(page, step, state.inputs), pageScripts.noteTypedBox, undefined, 1500);
  } catch (_) { /* the box is then compared with the typed text alone */ }
}

// Every box any send in this run re-reads, wherever the send sits: top level, a loop body, a branch, a popup option or
// a called workflow.
function typedRecheckKeys(node, out = new Set()) {
  if (!node || typeof node !== "object") return out;
  for (const k of asArray(asObject(node.handler_hints).recheck_typed)) out.add(k);
  for (const v of Object.values(node)) typedRecheckKeys(v, out);
  return out;
}

async function checkTypedBoxes(ctx, state, step, i, page, resolve = resolveStep) {
  for (const key of asArray(asObject(step.handler_hints).recheck_typed)) {
    const box = state.typedBoxes && state.typedBoxes.get(key);
    if (!box) continue; // this run did not type it (a resumed call, a skipped step): nothing to compare with
    let said = null;
    try {
      said = await evalOn(await resolve(page, box.step, state.inputs), pageScripts.typedBoxHolds, box.typed, 1500);
    } catch (_) { said = null; }
    if (said !== "different") continue; // gone or unreadable: can't tell, which never stops a run
    const fp = asObject(asObject(box.step.identity_bundle).fingerprint);
    const name = String(fp.label_text || fp.aria_label || fp.placeholder || "").trim().slice(0, 60);
    ctx.tracker.emit("step_fail", { si: i, fc: "typed_box_changed" });
    appendRecoveryEvent({ event: "typed_box_changed", slug: ctx.slug, step_index: i, box: key });
    throw stepFailure(step, i, Object.assign(
      new Error(`The box no longer holds what was typed${name ? ` (the "${name}" box)` : ""}. The form was not sent, and nothing was typed again.`),
      { fault: true, faultKind: "box_changed" },
    ), null, state.warnings);
  }
  // The send takes them: in a loop, the next row's send compares only with what that row typed.
  for (const key of asArray(asObject(step.handler_hints).recheck_typed)) if (state.typedBoxes) state.typedBoxes.delete(key);
}

// Click a visible dialog button the PERSON chose by its label -- the unknown-popup path, where no
// compiled option exists to run. Scoped to the topmost open dialog and an exact accessible-name
// match, so a same-named button elsewhere on the page can never be hit. The label came from the
// live dialog inventory and was picked by a human, never by a model.
async function clickDialogButtonByLabel(page, label) {
  const dialogs = page.locator(DIALOG_SELECTOR);
  const button = dialogs.last().getByRole("button", { name: label, exact: true });
  await clickFirst(button, { timeout: 5000 });
}

// RT-9: a destructive choice is checked HERE, at the fork's own index. The guard can't pause
// inside an option body (the cursor would be lost), so look before running it.
function forkGuard(ctx, state, step, page, i, destructive) {
  if (!(destructive && ctx.guard && ctx.guard.pause && !ctx.guard.released && !ctx.dryRun)) return;
  if (state.loopDepth > 0) {
    ctx.tracker.emit("step_fail", { si: i, fc: "guard_inside_loop" });
    throw stepFailure(step, i, new Error(
      "Test stopped before a repeated step that can't be undone: the guard can't pause inside a loop. " +
      "Turn the guard off to run it, or test it somewhere safe."
    ), null, state.warnings);
  }
  throw Object.assign(new Error("guard_pause"), { guardPause: true, stepIndex: i, step, page, remaining: 1 });
}

// Run one chosen option: the RT-9 guard check at the fork's own index, the option's steps through
// the real executeOneStep, then confirm the popup is actually gone.
async function runForkOption(ctx, state, step, page, i, option, title, answered) {
  const optionSteps = Array.isArray(option.steps) ? option.steps : [];

  forkGuard(ctx, state, step, page, i, optionSteps.some((s) => s && s.destructive === true));

  state.forkDepth = (state.forkDepth || 0) + 1;
  try {
    for (let j = 0; j < optionSteps.length; j++) {
      await executeOneStep(ctx, state, optionSteps, j);
    }
  } finally {
    state.forkDepth -= 1;
  }
  await confirmForkDialogClosed(ctx, state, step, page, i, answered, title, option.label || option.id);

  // Where the workflow goes from here (EXEC-49 G4). Default: carry on with the next recorded step.
  // "end": this path is a complete run on its own. "stop": the rest of the workflow does not cover
  // this path, so nothing past here may run. Inside a repeated step "end" would silently skip the
  // remaining rows, so there it stops too.
  const then = option.then === "end" || option.then === "stop" ? option.then : "rejoin";
  if (then === "end" && !(state.loopDepth > 0)) {
    appendRecoveryEvent({ event: "fork_option_end", slug: ctx.slug, step_index: i, option: option.id });
    throw Object.assign(new Error("run_ended"), { runEnded: true, stepIndex: i });
  }
  if (then !== "rejoin") {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_option_stop" });
    appendRecoveryEvent({ event: "fork_option_stop", slug: ctx.slug, step_index: i, option: option.id });
    throw stepFailure(step, i, Object.assign(
      new Error(`Stopped after "${option.label || option.id}" in the "${title}" popup: the rest of this workflow does not cover that path.`),
      { forkDecisionNeeded: true },
    ), null, state.warnings);
  }
}

// The choice must have actually dealt with the popup. THAT popup (`answered`: the fork state, or the
// signature of the live popup taken before the click) still on screen means the click did nothing (or
// the app re-asked) -- failing here is cleaner than the next step tripping over it. A different surface
// is not this popup: a progress tray or "complete" notice opening right after the answer is the app
// working, so it is passed over, and a different blocking popup is left to the next step, with a warning.
async function confirmForkDialogClosed(ctx, state, step, page, i, answered, title, chosenLabel) {
  if (ctx.dryRun) return;
  let seen = null;
  const closed = await pollNegative(async () => {
    seen = await observeDialog(page, ctx);
    return !fork.stillShowing(answered, seen);
  }, 3000);
  if (!closed) {
    if (seen && seen.native) dismissNativeQuestions(ctx.dialogQueue); // the run ends: never leave its evidence waiting on it
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_dialog_still_open" });
    throw stepFailure(step, i, new Error(`The "${title}" popup is still open after choosing "${chosenLabel}".`), null, state.warnings);
  }
  const cls = fork.classifySurface(seen);
  if (cls && cls !== "notice" && fork.blocksPage(seen)) {
    state.warnings.push(`After choosing "${chosenLabel}" in the "${title}" popup, another popup ("${(seen && seen.title) || "untitled"}") appeared.`);
  }
}

// Picks the first option whose probe (an identity bundle or a selector) is on the page, polling up to
// timeout_ms, and runs that option's steps as full steps. None appearing is a failure: this is the
// workflow itself, and carrying on without it would report a pass for work that never happened.
async function runVariantBranchStep(ctx, state, step, page, i) {
  const options = Array.isArray(step.options) ? step.options.filter((o) => o && typeof o === "object") : [];
  if (!options.length) {
    ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
    throw stepFailure(step, i, Object.assign(new Error("branch step has no options"), { badInput: true }), null, state.warnings);
  }
  const deadline = Date.now() + (Number(step.timeout_ms) || 5000);
  let chosen = -1;
  for (;;) {
    for (let k = 0; k < options.length && chosen < 0; k++) {
      if (await probePresent(page, options[k], state.inputs, 0)) chosen = k;
    }
    if (chosen >= 0 || Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (chosen < 0) {
    ctx.tracker.emit("step_fail", { si: i, fc: "branch_no_match" });
    throw stepFailure(step, i, new Error(
      "None of the known ways this workflow can go from here appeared on the page. The app may have changed, or it is a way nobody recorded yet.",
    ), null, state.warnings);
  }
  ctx.tracker.emit("branch_chosen", { si: i, opt: chosen });
  const body = Array.isArray(options[chosen].steps) ? options[chosen].steps : [];
  state.forkDepth = (state.forkDepth || 0) + 1; // a guard pause has no cursor inside a branch body yet
  try {
    for (let j = 0; j < body.length; j++) await executeOneStep(ctx, state, body, j);
  } finally {
    state.forkDepth -= 1;
  }
}

// EXEC-49 P5 -- an UNRECORDED popup that asks a question, on a run whose caller can reason (an MCP
// client, or Build Studio's test with "let AI answer" on). The run parks and asks that caller to pick
// one of the popup's own visible buttons, deciding from the user's goal and asking the user when unsure.
// Never offered when any button looks irreversible (delete, pay, send, publish...), never inside a
// loop or an option body (a pause there has no cursor to resume from), never in a dry run: those stop.
function agentPopupPause(ctx, state, step, page, i, probe, { acted = false, known = false, baseline = null, personOnly = false } = {}) {
  const title = (probe && probe.title) || "a popup";
  const stop = (why) => {
    ctx.tracker.emit("fork_decided", { si: i, st: "unknown", mode: "stop", src: "agent_gate" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", mode: "stop", source: "agent_gate", title, why });
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(
      new Error(`Needs a decision: ${title}. ${why} Nothing was changed. Tell Conxa in the chat how this popup should be handled.`),
      { forkDecisionNeeded: true },
    ), null, state.warnings);
  };
  if (ctx.dryRun) stop("A dry run does not answer popups.");
  if (state.loopDepth > 0 || state.forkDepth > 0) stop("Nobody can be asked inside a repeated or conditional step.");
  const { choices, blockedBy } = fork.agentPopupChoices(probe);
  if (blockedBy) stop(`It has a button that can't be undone ("${blockedBy}"), so it is never answered automatically.`);
  ctx.tracker.emit("fork_paused", { si: i, st: "unknown", src: "agent" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", mode: "pause", reason: "agent_decides", source: "agent", title });
  throw Object.assign(new Error("fork_pause"), {
    forkPause: true,
    stepIndex: i,
    step,
    page,
    // The page as it was before the step's own action: the resume re-checks the step against it, as an unpaused
    // step is (BUILD-117 (4)). Kept on the park only, never sent to the caller.
    stateBaseline: acted ? baseline : null,
    info: {
      title,
      text: (probe && probe.text) || "",
      reason: "agent_decides",
      suggested: null,
      unknown: true,
      knownFromMap: !!known,
      agent: true,
      ...(personOnly ? { personOnly: true } : {}), // a notice or a form in the way: no model closes it, only a person
      acted: !!acted,
      ...(probe && probe.native ? { native: true } : {}), // the page's own OK/Cancel box: answered by run.js, not clicked
      ...(probe && probe.shim ? { shim: true } : {}), // refused in the page (armBoxShim): OK runs the step again with OK armed
      // The popup's text boxes the person may type into, and what identifies it, so the answer can be kept.
      ...(probe && !probe.native ? { fields: asArray(probe.fields), signature: popupMemory.signatureOf(probe), stepKey: stepKeyOf(step, i) } : {}),
      stepIntent: step.intent || step.type || "",
      choices,
    },
  });
}

// Ask if watched, stop if not (owner 2026-12-05, ASK-BELOW-90 2026-12-06): only a run a person is watching, outside
// loops, option bodies and dry runs, never at a step that cannot be undone, and once per step. A step before an
// irreversible one may ask (owner OD-1); the irreversible step itself never asks and never guesses.
function mayAskPerson(ctx, state, step) {
  return !!ctx.answerPopups && !ctx.scheduled && !ctx.dryRun && !(state.loopDepth > 0 || state.forkDepth > 0)
    && step.destructive !== true && step._pick_answer == null && step._element_answer == null;
}

// A pick is not an exact match: it fits two or three options equally well, or the nearest is below ACT_AT_SCORE. A run
// someone is watching asks which one (the pick has not been made, so the page is untouched); every other run stops and
// the ordinary "did not match" failure follows. Throws the pause; returns when it should not ask.
function askWhichOption(ctx, state, step, page, i, err) {
  if (!mayAskPerson(ctx, state, step)) return;
  const near = err.pickNear === true;
  const where = `Step ${i + 1}${step.intent ? ` (${step.intent})` : ""}`;
  ctx.tracker.emit("fork_paused", { si: i, st: "pick", src: near ? "near" : "tie" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "pause", reason: near ? "pick_near" : "pick_tied", source: near ? "near" : "tie" });
  throw Object.assign(new Error("fork_pause"), {
    forkPause: true,
    stepIndex: i,
    step,
    page,
    stateBaseline: null,
    info: {
      title: "Which one did you mean?",
      text: err.pickText ? `${where}: ${err.pickText}${err.noMemory ? "" : "\n\nYour answer is kept for this workflow and used next time."}`
        : `${where}: you asked for "${err.pickAsked}". ${near ? 'The list has no "' + err.pickAsked + '".' : "More than one fits."} Closest first:

Your answer is kept for this workflow and used next time.`,
      noMemory: !!err.noMemory,
      reason: near ? "pick_near" : "pick_tied",
      suggested: null,
      unknown: false,
      pickTie: true,
      pickNear: near,
      asked: String(err.pickAsked),
      stepIntent: step.intent || step.type || "",
      choices: [...err.tiedLabels.map((label) => ({ id: label, label, role: "normal" })),
        { id: fork.STOP_CHOICE, label: "None of these, stop the run", role: "stop" }],
    },
  });
}

function skipMissingStep(ctx, state, step, i, why = "") {
  state.skippedByInput.push({ index: i, intent: step.intent || "", input: why ? "name changed on the page" : "not on the page" });
  state.warnings.push(`Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} was skipped: ${why || "it isn't on the page"}.`);
  if (ctx.onPhase) ctx.onPhase(`step_${i}_skipped_missing`, { step: i });
}

// A click whose button is not there (a banner that does not always show), when the next step's own element is on the
// page. A step the author said may be missing, or a person already said to skip, is skipped, a scheduled run too; otherwise a watched run asks, and every
// other run fails as before. Never a step that cannot be undone, never in a loop or a dry run (owner, 2026-12-11).
// Returns true when the step was skipped; throws the pause when it asks.
async function missingStepSkipped(ctx, state, step, page, i, next) {
  const entry = await skippableStep(ctx, state, step, page, i, next);
  if (!entry) return false;
  if (step.may_be_missing === true || stepSkipMemory.has(ctx.stepSkips, entry)) {
    skipMissingStep(ctx, state, step, i);
    return true;
  }
  if (!mayAskPerson(ctx, state, step)) return false;
  if (learnedSteps.forStep(ctx.learned, stepKeyOf(step, i))) return false; // the person already showed what to do instead
  ctx.tracker.emit("fork_paused", { si: i, st: "skip", src: "missing" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "pause", reason: "step_missing", source: "missing" });
  throw Object.assign(new Error("fork_pause"), {
    forkPause: true,
    stepIndex: i,
    step,
    page,
    stateBaseline: null,
    info: {
      title: "This isn't on the page",
      text: `Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} uses "${entry.name}", which isn't on the page. The next step can go ahead without it.

Your answer is kept for this workflow and used next time.`,
      reason: "step_missing",
      suggested: null,
      unknown: false,
      skipStep: entry,
      stepIntent: step.intent || step.type || "",
      choices: [{ id: "skip", label: "Skip it and go on", role: "normal" },
        { id: fork.STOP_CHOICE, label: "Stop the run", role: "stop" }],
    },
  });
}

// What a "skip it" would be kept under, or null when this step may not be skipped (the rules above).
async function skippableStep(ctx, state, step, page, i, next) {
  if (step.type !== "click" || step.destructive === true || ctx.dryRun || state.loopDepth > 0 || state.forkDepth > 0) return null;
  // The recorded name as recorded, never with a typed value filled in: it is kept, and sent to the admin.
  const entry = { step_key: String(step.source_step_key || i), name: String(fingerprintName(asObject(asObject(step.identity_bundle).fingerprint)) || "").slice(0, 200) };
  if (!entry.name || !next || !next.identity_bundle || (next.tab && next.tab.id) !== (step.tab && step.tab.id)) return null;
  const nextIsThere = await resolveStep(page, next, state.inputs)
    .then(async (found) => !!found && await found.first().isVisible())
    .catch(() => false);
  return nextIsThere ? entry : null;
}

// The button is there under another name: a panel's one button, "Close helper", reads "Open helper" once the panel is
// closed (PG-27). The step may be done already, so the question about it also offers to skip it, under the same rules.
async function maySkipChanged(ctx, state, step, page, next) {
  return mayAskPerson(ctx, state, step) && !!(await skippableStep(ctx, state, step, page, 0, next));
}

// What the run says when it stops at a changed element (nothing was clicked, unless `acted`).
function elementChangedMessage(i, doubt, acted = false) {
  const shown = doubt.candidates.map((c) => `"${c.name}"`).join(" and ");
  return `Step ${i + 1} uses "${doubt.recorded}". The page now shows ${shown} instead${acted ? ". Something was already clicked or typed, so check the app first" : ", so nothing was clicked"}. `
    + "Run it yourself once and choose; Conxa keeps your choice.";
}

// The element this step used has another name on the page now. A watched run asks which of the candidates it is (nothing
// has been clicked); every other run stops. Throws the pause; returns when it should not ask.
function askWhichElement(ctx, state, step, page, i, doubt, maySkip = false) {
  const names = doubt.candidates.map((c) => normLabel(c.name));
  if (!mayAskPerson(ctx, state, step) || names.some((n) => !n) || new Set(names).size < names.length) return;
  // Two items match and none matches are different questions (T-UX-43). A name that came from a run's input is data:
  // its answer is for this run only, never kept and applied to the next one.
  const matching = doubt.candidates.filter((c) => normLabel(c.name).includes(normLabel(doubt.recorded))).length;
  const said = matching >= 2 ? `${matching} items match "${doubt.recorded}". Which one did you mean?`
    : `No item matches "${doubt.recorded}". What the page shows, closest first:`;
  // An answer that names a place on the page is for this step now: kept, it would also answer another step's "Add" (PG-25).
  const data = !!doubt.placed || JSON.stringify((step.identity_bundle || {}).fingerprint || {}).includes("{{");
  ctx.tracker.emit("fork_paused", { si: i, st: "element", src: "changed" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "pause", reason: "element_changed", source: "changed" });
  throw Object.assign(new Error("fork_pause"), {
    forkPause: true,
    stepIndex: i,
    step,
    page,
    stateBaseline: null,
    info: {
      title: "Is this the right one?",
      text: `Step ${i + 1}${step.intent ? ` (${step.intent})` : ""}: ${said}${maySkip ? "\n\nIf this step is already done, skip it. Skipping is for this run only." : ""}${data ? "" : `\n\n${maySkip ? "Any other" : "Your"} answer is kept for this workflow and used next time.`}`,
      noMemory: data,
      reason: "element_changed",
      suggested: null,
      unknown: false,
      pickTie: true,
      element: true,
      asked: String(doubt.recorded),
      stepIntent: step.intent || step.type || "",
      choices: [...doubt.candidates.map(({ name }) => ({ id: name, label: name, role: "normal" })),
        ...(maySkip ? [{ id: fork.SKIP_CHOICE, label: "Skip this step and go on", role: "normal" }] : []),
        { id: fork.STOP_CHOICE, label: "None of these, stop the run", role: "stop" }],
    },
  });
}

// A step failed and a decision popup is what is in the way. Put the question to the caller, unless the
// step can't be undone (that one fails closed) or this run has nobody to ask. Throws the pause; returns
// when it should not ask, and the ordinary failure follows.
async function askAboutBlockingPopup(ctx, state, step, page, i, primaryErr, baseline = null) {
  if (!ctx.answerPopups || step.destructive === true) return;
  const blocking = await observeDialog(page, ctx);
  if (!blocking) return;
  if (primaryErr.unknownOverlay) {
    // Asked by its buttons only when it is the popup in the way, and all of them may be answered so. Else handed over.
    if ((primaryErr.decisionDialog || {}).password) return; // also one in a frame, which `blocking` cannot see
    const labels = fork.probeLabelsRaw(blocking);
    if (labels.join("|") !== asArray((primaryErr.decisionDialog || {}).buttons).join("|")) return;
    if (labels.some(fork.isIrreversibleLabel) && mayHandOver(ctx, state, step)) return;
  }
  if (fork.isAskablePopup(blocking) || (primaryErr.unknownOverlay && fork.answeredByButtons(blocking))) {
    // A step the popup made fail is done again after the answer. Only a popup left open by a step that already
    // passed (`leftBehind`) is re-checked without repeating it.
    agentPopupPause(ctx, state, step, page, i, blocking, { acted: !!primaryErr.leftBehind, baseline, personOnly: !fork.isDecisionDialog(blocking) });
  }
}

// The person did something on the page, or it was done again from memory. The plan does not show what it was, so a run
// that needs a new sign-in never starts over after it: it could be done twice (server.js). Holds the ids of the learned
// steps done so far; it travels with the inputs over every pause, so none that cannot be undone is done again after one.
const byHandNow = (state, id) => { state.inputs.__by_hand = [...asArray(state.inputs.__by_hand), ...(id ? [id] : [])]; };

// The popup in the way (`popup`, popupInTheWay) as the memory reads it: the fuller reading of one the site marked, when
// that is the same one and not another panel, else what was seen in the way.
async function readPopup(page, ctx, popup) {
  const marked = await observeDialog(page, ctx);
  return marked && (!popup || marked.title === popup.title || fork.probeLabelsRaw(marked).join("|") === asArray(popup.buttons).join("|")) ? marked : popup;
}

const mayHandOver = (ctx, state, step) => !!ctx.context && (ctx.hostOwned || ctx.watch !== false) && mayAskPerson(ctx, state, step);

// An earlier "close it if it shows up" step that found nothing at its own place: is its popup the one there now?
async function closeLate(ctx, state, i, page) {
  if (ctx.dryRun) return false;
  for (const late of asArray(state.notShown).filter((one) => one.page === page)) {
    const io = { downloadQueue: ctx.downloadQueue, dialogQueue: ctx.dialogQueue, runKeep: state };
    await executeStep(page, { ...late.step, timeout_ms: 1000 }, state.inputs, io).catch(() => { io.nothingToClose = true; });
    if (io.nothingToClose) continue;
    state.notShown = state.notShown.filter((one) => one !== late);
    appendRecoveryEvent({ event: "late_popup_closed", slug: ctx.slug, step_index: i });
    return true;
  }
  return false;
}

// A popup its buttons cannot answer for the person (a form, one the site did not mark, one that pays or deletes): the
// person deals with it on the page and clicks Done, once per step. True when they did and the step may be tried again.
async function popupHandedOver(ctx, state, step, page, i, popup, frame) {
  const doneKey = `__handover_done_${i}`; // set when the run was parked for this and came back (server.js)
  const before = frame.popupHandled || Object.prototype.hasOwnProperty.call(state.inputs, doneKey);
  delete state.inputs[doneKey];
  if (before || !mayHandOver(ctx, state, step)) return false;
  frame.popupHandled = true;
  const signature = popupMemory.signatureOf(await readPopup(page, ctx, popup));
  const asked = { ...step, type: "handover", waitFor: "popup", message: `A popup${popup.title ? ` ("${popup.title}")` : ""} is in the way. Answer or close it, then click Done.`,
    learn: signature.button_labels.length ? {
      isStep: (payload) => pressedStep(step, payload, signature.button_labels),
      signature, step_key: stepKeyOf(step, i), ask: "What should happen when this popup shows up again?",
      choices: [{ id: "once", label: "Just once" }, { id: "sometimes", label: "Sometimes: do the same if it shows up" }, { id: "always", label: "Every time: wait for it" }],
      gone: async () => {
        const now = await readPopup(page, ctx, await popupInTheWay(page, step, state.inputs));
        return !now || !popupMemory.stillThere(popupMemory.signatureOf(now), signature);
      },
    } : null };
  const waited = await waitForPerson(ctx, state, asked, i, page);
  if (!waited.winner) throw Object.assign(new Error("handover_pause"), { handoverPause: true, stepIndex: i, step: asked, page, armed: waited.armed, dryRun: ctx.dryRun });
  byHandNow(state);
  ctx.tracker.emit("handover_resumed", { si: i, via: waited.winner, inCall: true, reason: "popup" });
  if (waited.didStep) state.inputs[`__handover_did_${i}`] = true; // the step was done by hand too: never done again
  return true;
}

// Did the person press this step's own element, not the popup's (`buttons`: what those are called), while the page was theirs?
function pressedStep(step, payload, buttons) {
  const name = normLabel(fingerprintName(asObject(asObject(step.identity_bundle).fingerprint)));
  const target = asObject(payload.target);
  return !!name && payload.action.action === step.type
    && !payload.dialog_ref && !(payload.popup_seen && buttons.some((b) => normLabel(b) === name))
    && [target.inner_text, target.aria_label, target.label_text, target.value_label].some((n) => normLabel(n) === name);
}

const POPUP_WAIT_MS = 4000;
const stepKeyOf = (step, i) => String(step.source_step_key || i);

// Do again what a person did by hand on an earlier run, as full steps on this step's own tab. Something that cannot be
// undone is done at most once in a run, whatever shows up again. True when it was done.
async function runLearned(ctx, state, step, i, page, entry, popup) {
  const risky = entry.steps.some((s) => s.destructive === true);
  if (ctx.dryRun || state.loopDepth > 0 || state.forkDepth > 0 || (risky && asArray(state.inputs.__by_hand).includes(entry.id))) return false;
  byHandNow(state, entry.id);
  const title = popup ? popup.title || "a popup" : step.intent || `step ${i + 1}`;
  appendRecoveryEvent({ event: "learned_steps", slug: ctx.slug, step_index: i, count: entry.steps.length });
  // The person said yes to doing it without asking, so a test's own pause does not stop inside it.
  const own = structuredClone(entry.steps).map((s) => ({ ...s, tab: step.tab, ...(s.destructive ? { run_without_asking: true } : {}) }));
  state.forkDepth = (state.forkDepth || 0) + 1;
  try {
    for (let j = 0; j < own.length; j++) await executeOneStep(ctx, state, own, j);
  } finally {
    state.forkDepth -= 1;
  }
  if (popup && await observeDialog(page, ctx)) await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(popup), title, "what you did before");
  state.warnings.push(popup ? `The "${title}" popup was dealt with the way it was done by hand before.`
    : `Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} was done the way it was done by hand before: the page is not as recorded.`);
  return true;
}

// The page is not as recorded: this step's own element is nowhere. Done by hand on an earlier run, it is done that way
// again; otherwise the watching person does it, once. True when the step was done. Never a step that cannot be undone.
async function stepDoneByHand(ctx, state, step, i, page) {
  if (step.destructive === true || !BY_HAND.has(step.type)) return false;
  const entry = learnedSteps.forStep(ctx.learned, stepKeyOf(step, i));
  if (entry && await runLearned(ctx, state, step, i, page, entry, null)) return true;
  if (!ctx.keepLearned || !mayHandOver(ctx, state, step)) return false;
  const asked = { ...step, type: "handover", byHand: true, waitFor: "page", message: `This page is not as it was recorded, so ${step.intent ? `"${step.intent}"` : `step ${i + 1}`} can't be done. Do that one step yourself, then click Done.`,
    learn: { signature: null, step_key: stepKeyOf(step, i), ask: "What should happen the next time this is missing?",
      choices: [{ id: "once", label: "Just once: ask me again" }, { id: "always", label: "Every time: do what I did" }], gone: async () => true } };
  const waited = await waitForPerson(ctx, state, asked, i, page);
  if (!waited.winner) throw Object.assign(new Error("handover_pause"), { handoverPause: true, stepIndex: i, step: asked, page, armed: waited.armed, dryRun: ctx.dryRun });
  byHandNow(state);
  ctx.tracker.emit("handover_resumed", { si: i, via: waited.winner, inCall: true, reason: "page_differs" });
  state.warnings.push(`Step ${i + 1}${step.intent ? ` (${step.intent})` : ""} was done by hand.`);
  return true;
}
const BY_HAND = new Set(["click", "dblclick", "type", "fill", "select", "select_option", "set_radio", "set_checkbox", "check", "uncheck"]);

const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

// Type what the person typed into the popup's own boxes, found by the words on them, inside that popup only.
async function fillPopupFields(page, probe, fills) {
  for (const f of asArray(probe && probe.fields)) {
    const text = fills && fills[f.label];
    if (typeof text !== "string") continue;
    const dialog = page.locator(DIALOG_SELECTOR).last();
    const box = f.by === "placeholder" ? dialog.getByPlaceholder(f.label, { exact: true }) : dialog.getByLabel(f.label, { exact: true });
    await box.first().fill(text, { timeout: 5000 });
  }
}

// A popup the person answered on an earlier run (popup_memory.js, or the workflow's own popup_answers): type what they
// typed and press what they pressed. Needs nobody watching. Returns true when the popup was answered.
async function applySavedPopup(ctx, state, step, i, page, popup = null) {
  const have = [...asArray(ctx.popupAnswers), ...asArray(ctx.learned)];
  if (!have.length) return false;
  let probe = await observeDialog(page, ctx);
  // "Every time": this popup belongs before this step, so give it a few seconds to show. Missing, the step goes ahead.
  const due = have.filter((a) => a.signature && a.often === "always" && a.step_key === stepKeyOf(step, i));
  if (!popup && !probe && due.length && !ctx.dryRun) {
    // One the site did not mark is seen only by what it covers.
    await pollPositive(async () => !!((probe = await observeDialog(page, ctx)) || (popup = await popupInTheWay(page, step, state.inputs))), POPUP_WAIT_MS).catch(() => {});
  }
  const there = await readPopup(page, ctx, popup);
  const byHand = learnedSteps.forPopup(ctx.learned, popupMemory.signatureOf(there || {}));
  if (byHand) return runLearned(ctx, state, step, i, page, byHand, there);
  const saved = popupMemory.match(ctx.popupAnswers, probe);
  if (!saved) return false;
  const title = probe.title || "a popup";
  if (ctx.dryRun) {
    state.warnings.push(`Dry run: did not click "${saved.choice}" in the "${title}" popup.`);
    return false;
  }
  countSurface(ctx, state, step, i, `saved:${i}`, title);
  ctx.tracker.emit("fork_decided", { si: i, st: "unknown", mode: "run", src: "saved" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", option: saved.choice, mode: "run", source: "saved", title });
  try {
    await fillPopupFields(page, probe, saved.fills);
    await clickDialogButtonByLabel(page, saved.choice);
  } catch (e) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_click_failed" });
    throw stepFailure(step, i, e, null, state.warnings);
  }
  await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(probe), title, saved.choice);
  state.warnings.push(`The "${title}" popup was answered with "${saved.choice}", as chosen before.`);
  return true;
}

// Resume of an agent pause on a step that is NOT a fork: answer the popup with the chosen button, then
// either carry on (the step's own action had not run) or only re-check its result (it had: running it
// again could do the work twice). Called from executeOneStep when server.js bound the answer.
// Returns true when the step is finished (its result was re-checked), false when it should now run.
async function answerBlockingPopup(ctx, state, step, page, i, openedTab = null) {
  const choice = String(state.inputs[`__fork_choice_${i}`]);
  const acted = state.inputs[`__fork_acted_${i}`] === 1;
  const byAgent = state.inputs[`__fork_agent_${i}`] === 1;
  // Wording only: Studio's test put the popup to the person, not to a model (BUILD-117 (4)). Every rule stays the agent's.
  const byPerson = state.inputs[`__fork_person_${i}`] === 1;
  const baseline = state.inputs[`__fork_baseline_${i}`] || null; // the page before the step's own action (server.js)
  const shim = state.inputs[`__fork_shim_${i}`] === 1; // the box was refused in the page, none is open (armBoxShim)
  const fills = state.inputs[`__fork_fills_${i}`] || null;
  for (const k of ["choice", "acted", "agent", "person", "baseline", "shim", "fills"]) delete state.inputs[`__fork_${k}_${i}`];
  const fail = (code, message, extra = {}) => {
    dismissNativeQuestions(ctx.dialogQueue); // the run ends here: an OK/Cancel box left open would hang its evidence
    ctx.tracker.emit("step_fail", { si: i, fc: code });
    throw stepFailure(step, i, Object.assign(new Error(message), extra), null, state.warnings);
  };
  const who = byAgent && !byPerson ? "agent" : "human";
  const byWhom = byAgent && !byPerson ? "by the assistant" : "by a person";

  if (choice === fork.STOP_CHOICE) {
    ctx.tracker.emit("fork_decided", { si: i, st: "unknown", mode: "stop", src: who });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "stop", source: who });
    fail("fork_stopped_by_user", "Stopped at the popup, as you chose.", { forkDecisionNeeded: true });
  }

  if (shim) {
    // The page already got Cancel when the step ran. OK: run the step again with OK armed for its next confirm().
    // Cancel: nothing more to press, the step's result is only re-checked below.
    const ok = fork.norm(choice) === "ok";
    countSurface(ctx, state, step, i, "unknown", "confirm");
    ctx.tracker.emit("fork_decided", { si: i, st: "unknown", opt: choice, mode: "run", src: who });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", option: choice, mode: "run", source: who, title: "confirm" });
    state.warnings.push(`The page's OK/Cancel box was answered with "${choice}" ${byWhom}.`);
    if (ok) {
      await setBoxShim(page, true, state, true);
      return false;
    }
  }
  const probe = shim ? null : await observeDialog(page, ctx);
  if (!probe) {
    // Whoever answered (or the person, in the page) already closed it.
    if (!shim) ctx.tracker.emit("fork_decided", { si: i, st: "unknown", mode: "handled_in_page", src: who });
  } else {
    const labels = new Set(fork.probeLabelsRaw(probe).map((l) => fork.norm(l)));
    const title = probe.title || "a popup";
    if (!labels.has(fork.norm(choice))) {
      fail("fork_choice_invalid", `The popup changed: "${choice}" is no longer one of its buttons.`, { badInput: true });
    }
    // Checked again at click time, not only when the choices were offered: the popup may have changed.
    if (byAgent && fork.isIrreversibleLabel(choice)) {
      fail("fork_decision_needed", `"${choice}" can't be undone, so it is never chosen automatically. Nothing was changed.`, { forkDecisionNeeded: true });
    }
    countSurface(ctx, state, step, i, "unknown", title);
    ctx.tracker.emit("fork_decided", { si: i, st: "unknown", opt: choice, mode: "run", src: who });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", option: choice, mode: "run", source: who, title });
    if (ctx.dryRun) {
      state.warnings.push(`Dry run: did not click "${choice}" in the "${title}" popup.`);
    } else {
      try {
        if (probe.native) {
          // The page's own OK/Cancel box: pressed through the browser, with the button the caller named. A prompt keeps
          // the text the page put in it; nothing is typed.
          const d = ctx.dialogQueue.shift();
          if (fork.norm(choice) === "ok") await d.accept(typeof d.defaultValue === "function" ? d.defaultValue() : undefined);
          else await d.dismiss();
        } else {
          await fillPopupFields(page, probe, fills);
          await clickDialogButtonByLabel(page, choice);
        }
      } catch (e) {
        ctx.tracker.emit("step_fail", { si: i, fc: "fork_click_failed" });
        throw stepFailure(step, i, e, null, state.warnings);
      }
      await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(probe), title, choice);
    }
    state.warnings.push(probe.native
      ? `The page's OK/Cancel box was answered with "${choice}" ${byWhom}.`
      : `The "${title}" popup was answered with "${choice}" ${byWhom}.`);
  }

  if (!acted) return false; // the way is clear: do the step (again), then its own check
  // The step had already passed and left this popup behind: check its result, never redo it.
  const verdict = await verifyStep(page, step, state.inputs, baseline, ctx.dialogQueue, { openedTab }).catch(() => null);
  if (verdict && verdict.pass) {
    emitVerifyResult(ctx, i, verdict);
    await proveStep(ctx, state, step, i, { verify: verdict });
    ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_after_popup" });
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return true;
  }
  fail("verify_fail_after_popup", `Step ${i + 1} had already run; after the popup was answered its result still could not be confirmed. It was not run again.`, { verifyFail: true });
  return true;
}

// A surface the run keeps handling is a loop, not progress. Counted per (popup, loop row, called
// workflow), because a legitimate "Saved" confirmation inside a for_each shows once per row.
const MAX_SURFACE_HANDLINGS = 2;

function countSurface(ctx, state, step, i, stateId, title) {
  const row = state.loopCursor && state.loopCursor.rowId != null ? String(state.loopCursor.rowId) : "";
  const key = [stateId, fork.norm(fork.valueFreeTitle(title)), row, (ctx.callStack || []).join(">")].join("|");
  state.surfaceCounts = state.surfaceCounts || new Map();
  const n = (state.surfaceCounts.get(key) || 0) + 1;
  state.surfaceCounts.set(key, n);
  if (n > MAX_SURFACE_HANDLINGS) {
    ctx.tracker.emit("step_fail", { si: i, fc: "surface_loop" });
    appendRecoveryEvent({ event: "surface_loop", slug: ctx.slug, step_index: i, state: stateId, title, count: n });
    throw stepFailure(step, i, Object.assign(
      new Error(`The "${title}" popup keeps coming back (${n} times in this run), so the run was stopped instead of answering it again.`),
      { forkDecisionNeeded: true },
    ), null, state.warnings);
  }
}

// A popup the previous fork step knows, caught on one of the next two steps (G5). Only a state the
// fork lists is acted on: a stranger stays "left alone" as before.
async function handleLateFork(ctx, state, steps, i, step, page) {
  const armed = state.armedFork;
  if (armed.steps !== steps) return;
  if (i > armed.until) { state.armedFork = null; return; }
  if (i <= armed.forkIndex || state.forkDepth > 0 || ctx.dryRun) return;
  const probe = await observeDialog(page, ctx);
  const seen = fork.matchState(probe, armed.states);
  if (seen.kind !== "state") return;
  state.armedFork = null;
  const stateId = seen.state.id;
  const title = (seen.state.signature && seen.state.signature.title) || (probe && probe.title) || "a popup";
  let decision;
  try {
    decision = fork.decide(seen.state, state.inputs, { loopDepth: state.loopDepth || 0 });
  } catch (e) {
    ctx.tracker.emit("step_fail", { si: i, fc: e && e.badInput ? "bad_input" : "fork_decision" });
    throw stepFailure(step, i, e, null, state.warnings);
  }
  // The test guard pauses at the fork's own index, which is behind us now: a destructive option
  // cannot be paused for here, so it stops rather than running unguarded.
  if (decision.do === "run" && ctx.guard && ctx.guard.pause && !ctx.guard.released
      && (decision.option.steps || []).some((s) => s && s.destructive === true)) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(
      new Error(`The "${title}" popup opened late and its answer can't be undone; the test guard is on, so the test stopped.`),
      { forkDecisionNeeded: true },
    ), null, state.warnings);
  }
  ctx.tracker.emit("fork_observed", { si: i, st: stateId, late: 1 });
  await actOnForkDecision(ctx, state, step, page, i, decision, { stateId, title, probe, seen, known: null, late: true });
}

// What to do once a fork has decided. Shared by the fork step itself and by a late popup (a known
// state that opened after the watch window closed, caught on one of the next steps). Returns
// "continue" when the popup was left alone, nothing otherwise. `late` degrades a pause to a stop:
// the resume path for a pause is bound to the fork step's own index.
async function actOnForkDecision(ctx, state, step, page, i, decision, { stateId, title, probe, seen, known, late = false }) {
  if (late && decision.do === "pause") {
    ctx.tracker.emit("fork_decided", { si: i, st: stateId, mode: "stop", src: "late" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, mode: "stop", source: "late", title });
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(new Error(`Needs a decision: ${title}. It opened after the step that was meant to handle it.`), { forkDecisionNeeded: true }), null, state.warnings);
  }

  if (decision.do === "continue") {
    // Nothing here is evidence of a choice, or the author said to leave it. Click nothing and go
    // on as recorded; the warning travels with the run, so if this surface is what blocks the
    // next step, that step's failure names it.
    ctx.tracker.emit("fork_decided", { si: i, st: stateId, mode: "continue", src: "policy" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, mode: "continue", source: "policy", title });
    state.warnings.push(`"${title}" was on screen and was left alone; the run went on as recorded.`);
    return "continue";
  }

  if (decision.do === "pause") {
    // A decision a person asked to be asked about (policy.reviewed). Park the page and hand
    // server.js the question; it resumes through __fork_choice_<i>. Never answered by a model on
    // the person's behalf.
    ctx.tracker.emit("fork_paused", { si: i, st: stateId });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, mode: "pause", reason: decision.reason, title });
    throw Object.assign(new Error("fork_pause"), {
      forkPause: true,
      stepIndex: i,
      step,
      page,
      info: {
        title,
        text: (probe && probe.text) || "",
        reason: decision.reason,
        suggested: decision.suggested || null,
        unknown: seen.kind !== "state",
        knownFromMap: !!known,
        choices: fork.pauseChoices(seen.kind === "state" ? seen.state : null, probe).map((c) => {
          // A popup the app map knows: say which of its real buttons are risky. The labels are
          // still only the ones on screen, so the answer can never name an invented action.
          const role = known && c.role === "unknown" ? appKnowledge.roleOf(known, c.label) : null;
          return role ? { ...c, role } : c;
        }),
      },
    });
  }

  if (decision.do === "click") {
    countSurface(ctx, state, step, i, stateId, title);
    // The author's standing policy for a popup the app map knows (set in the App maps page, shipped
    // with the skill). Same safety as a fork's `auto`: only a visible button, a consequential one
    // only when the author approved it (decideKnown), and the destructive guard still applies.
    ctx.tracker.emit("fork_decided", { si: i, st: stateId, opt: decision.label, mode: "run", src: decision.source });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, option: decision.label, mode: "run", source: decision.source, title });
    forkGuard(ctx, state, step, page, i, appKnowledge.roleOf(known, decision.label) === "consequential");
    if (ctx.dryRun) {
      state.warnings.push(`Dry run: did not click "${decision.label}" in the "${title}" popup.`);
      return;
    }
    try {
      await clickDialogButtonByLabel(page, decision.label);
    } catch (e) {
      ctx.tracker.emit("step_fail", { si: i, fc: "fork_click_failed" });
      throw stepFailure(step, i, e, null, state.warnings);
    }
    await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(probe), title, decision.label);
    return;
  }

  if (decision.do === "stop") {
    const message = decision.message || `Needs a decision: ${title}`;
    ctx.tracker.emit("fork_decided", { si: i, st: stateId, mode: "stop", src: "policy" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, mode: "stop", source: "policy", title });
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(new Error(message), { forkDecisionNeeded: true }), null, state.warnings);
  }

  const option = decision.option;
  countSurface(ctx, state, step, i, stateId, title);
  ctx.tracker.emit("fork_decided", { si: i, st: stateId, opt: option.id, mode: "run", src: decision.source });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: stateId, option: option.id, mode: "run", source: decision.source, title });
  await runForkOption(ctx, state, step, page, i, option, title, seen.state);
}

async function runForkStep(ctx, state, step, page, i) {
  const states = Array.isArray(step.states) ? step.states : [];
  if (!states.length) {
    ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
    throw stepFailure(step, i, Object.assign(new Error("outcome_fork step has no states"), { badInput: true }), null, state.warnings);
  }

  // Resuming after a person answered: server.js bound their choice under __fork_choice_<i>.
  const choiceKey = `__fork_choice_${i}`;
  if (Object.prototype.hasOwnProperty.call(state.inputs, choiceKey)) {
    const choice = String(state.inputs[choiceKey]);
    delete state.inputs[choiceKey];
    return runForkAnswer(ctx, state, step, page, i, states, choice);
  }

  const timeoutMs = fork.clampTimeout(step.timeout_ms);
  const deadline = Date.now() + timeoutMs;

  // Watch for up to timeout_ms: a dialog can open a beat after the triggering action returns.
  // A known state ends the wait at once. Anything else keeps being watched: a toast or progress
  // panel goes away on its own (the last look is then clean), and a real popup may arrive behind it.
  let probe = null;
  let seen = { kind: "clean" };
  for (;;) {
    probe = await observeDialog(page, ctx);
    seen = fork.matchState(probe, states);
    if (seen.kind === "state" || Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, Math.min(200, Math.max(0, deadline - Date.now()))));
  }

  if (seen.kind === "clean") {
    ctx.tracker.emit("fork_observed", { si: i, st: "clean" });
    ctx.tracker.emit("fork_clean", { si: i });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "clean", mode: "none", source: "observed" });
    return "clean";
  }

  let decision;
  let stateId = "unknown";
  let title = (probe && probe.title) || "a popup";
  let known = null; // a popup the app map knows although this fork does not list it
  try {
    if (seen.kind === "state") {
      stateId = seen.state.id;
      title = (seen.state.signature && seen.state.signature.title) || title;
      decision = fork.decide(seen.state, state.inputs, { loopDepth: state.loopDepth || 0 });
    } else {
      ctx.tracker.emit("fork_unknown", { si: i });
      known = appKnowledge.lookupPopup(ctx.appKnowledge, appKnowledge.hostOf(safePageUrl(page)), probe);
      emitAppObs(ctx.tracker, i, safePageUrl(page), probe && probe.title, fork.probeLabelsRaw(probe), !!known);
      if (known) {
        stateId = `map:${known.id}`;
        decision = appKnowledge.decideKnown(known, probe, { loopDepth: state.loopDepth || 0 });
      } else {
        decision = fork.decideUnknown(step, probe, { loopDepth: state.loopDepth || 0 });
      }
    }
  } catch (e) {
    ctx.tracker.emit("step_fail", { si: i, fc: e && e.badInput ? "bad_input" : "fork_decision" });
    throw stepFailure(step, i, e, null, state.warnings);
  }
  ctx.tracker.emit("fork_observed", { si: i, st: stateId });

  // EXEC-49 P5: a popup this fork never heard of, on a run whose caller can reason: ask it (the
  // popup's own visible buttons only; irreversible-looking ones and loops stop instead).
  if (seen.kind !== "state" && decision.do === "continue") {
    if (await applySavedPopup(ctx, state, step, i, page)) return;
    if (ctx.answerPopups && fork.isAskablePopup(probe)) return agentPopupPause(ctx, state, step, page, i, probe, { known: !!known });
  }
  return actOnForkDecision(ctx, state, step, page, i, decision, { stateId, title, probe, seen, known });
}

// Re-entry after a person chose. Looks at the page again rather than trusting the park: the
// person may have clicked in the page themselves, or the app may have shown something else.
async function runForkAnswer(ctx, state, step, page, i, states, choice) {
  if (choice === fork.STOP_CHOICE) {
    ctx.tracker.emit("fork_decided", { si: i, st: "answered", mode: "stop", src: "human" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "stop", source: "human" });
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_stopped_by_user" });
    throw stepFailure(step, i, Object.assign(new Error("Stopped at the popup, as you chose."), { forkDecisionNeeded: true }), null, state.warnings);
  }

  const probe = await observeDialog(page, ctx);
  const seen = fork.matchState(probe, states);

  if (seen.kind === "clean") {
    // The person dealt with it in the page themselves.
    ctx.tracker.emit("fork_decided", { si: i, st: "answered", mode: "handled_in_page", src: "human" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "handled_in_page", source: "human" });
    return;
  }

  const title = (probe && probe.title) || "a popup";
  if (seen.kind === "state") {
    const option = fork.findOption(seen.state, choice);
    if (!option) {
      ctx.tracker.emit("step_fail", { si: i, fc: "fork_choice_invalid" });
      throw stepFailure(step, i, Object.assign(new Error(`"${choice}" is not one of the choices for the "${title}" popup.`), { badInput: true }), null, state.warnings);
    }
    countSurface(ctx, state, step, i, seen.state.id, title);
    ctx.tracker.emit("fork_decided", { si: i, st: seen.state.id, opt: option.id, mode: "run", src: "human" });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: seen.state.id, option: option.id, mode: "run", source: "human", title });
    await runForkOption(ctx, state, step, page, i, option, title, seen.state);
    return;
  }

  // An unrecognised popup: the person picked one of its visible buttons by label.
  const labels = new Set(fork.probeLabelsRaw(probe).map((l) => fork.norm(l)));
  if (!labels.has(fork.norm(choice))) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_choice_invalid" });
    throw stepFailure(step, i, Object.assign(new Error(`The popup changed: "${choice}" is no longer one of its buttons.`), { badInput: true }), null, state.warnings);
  }
  if (state.inputs[`__fork_agent_${i}`] === 1 && fork.isIrreversibleLabel(choice)) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_decision_needed" });
    throw stepFailure(step, i, Object.assign(new Error(`"${choice}" can't be undone, so it is never chosen automatically. Nothing was changed.`), { forkDecisionNeeded: true }), null, state.warnings);
  }
  countSurface(ctx, state, step, i, "unknown", title);
  ctx.tracker.emit("fork_decided", { si: i, st: "unknown", opt: choice, mode: "run", src: state.inputs[`__fork_agent_${i}`] === 1 ? "agent" : "human" });
  appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", option: choice, mode: "run", source: "human", title });
  if (ctx.dryRun) {
    state.warnings.push(`Dry run: did not click "${choice}" in the "${title}" popup.`);
    return;
  }
  try {
    await fillPopupFields(page, probe, state.inputs[`__fork_fills_${i}`]);
    await clickDialogButtonByLabel(page, choice);
  } catch (e) {
    ctx.tracker.emit("step_fail", { si: i, fc: "fork_click_failed" });
    throw stepFailure(step, i, e, null, state.warnings);
  }
  await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(probe), title, choice);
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
  // though, is exactly the call server.js's checkRetryBudget() gates on — clearing it here too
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
    // the run ultimately passes or fails (see stepFailure above and the success-path return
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
  // hostRunId (not runId — see host_browser.js/server.js's _hostRunId comment) is what a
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

  // A step that can't be undone never runs straight after a free agent span (TRD 11.7): the editor and the build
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

// The most free agent spans one run may start (TRD 11.7); Studio mirrors it (patch_gate.MAX_AGENT_SPANS_PER_RUN).
const MAX_AGENT_SPANS_PER_RUN = 5;

// The only span allowed right before an irreversible step: a question with no actions whose one valid answer is yes
// and whose no ends the run, so it can gate WHETHER the step runs, never what it acts on (patch_gate.is_confirm_only_span).
function isConfirmOnlySpan(span) {
  const answer = span.answer || {};
  const schema = answer.schema || {};
  const props = schema.properties || {};
  const c = props.confirmed;
  return !(Array.isArray(span.allowed) && span.allowed.length) && Object.keys(props).length === 1 && !!c
    && c.type === "boolean" && Array.isArray(c.enum) && c.enum.length === 1 && c.enum[0] === true
    && Object.keys(c).every((k) => ["type", "enum", "description"].includes(k))
    && Array.isArray(schema.required) && schema.required.length === 1 && schema.required[0] === "confirmed"
    && (answer.on_failure || "abort") === "abort";
}

// Why a workflow with an agent step can't be scheduled, in the words the person reads. A "go ahead?" step is built as
// an agent step too, and must not be blamed on an AI (MD-18). Never the folder name.
function scheduleRefusal(name, steps) {
  const spans = [];
  const list = (x) => (Array.isArray(x) ? x : []);
  const walk = (items) => { // loop bodies, branches and popup options too, as execution_capabilities walks them
    for (const s of list(items)) {
      if (!s) continue;
      if (s.type === "agent_span") spans.push(s);
      walk(s.steps);
      walk(s.body);
      for (const o of [...list(s.options), ...list(s.states).flatMap((st) => list(st && st.options))]) walk(o && o.steps);
    }
  };
  walk(steps);
  const who = name ? `"${name}"` : "This workflow";
  const why = spans.length && spans.every(isConfirmOnlySpan)
    ? "asks for your yes before one of its steps, so someone has to be there when it runs"
    : "has a part that an AI carries out while it runs";
  return `${who} ${why}. It can't be put on a schedule. Run it yourself when you want it done.`;
}

// Index of a free agent span sitting directly before a step marked destructive, or -1.
function spanBeforeIrreversible(steps) {
  for (let i = 0; i + 1 < steps.length; i++) {
    const span = steps[i], next = steps[i + 1];
    if (span && span.type === "agent_span" && !isConfirmOnlySpan(span) && next && next.destructive === true) return i;
  }
  return -1;
}

// ── run_if and outputs ───────────────────────────────────────────────────────────────────────

// { input, op: "not_empty" | "equals" | "not_equals", value? }. Anything malformed means "run the
// step": a bad condition must never silently remove a step from a run.
function runIfDecision(step, inputs) {
  const cond = step && step.run_if;
  if (!cond || typeof cond !== "object" || !cond.input) return null;
  const raw = inputs ? inputs[cond.input] : undefined;
  const have = raw !== undefined && raw !== null && String(raw).trim() !== "";
  const op = String(cond.op || "not_empty");
  let run;
  if (op === "not_empty") run = have;
  else if (op === "equals") run = have && String(raw).trim() === String(cond.value ?? "").trim();
  else if (op === "not_equals") run = !have || String(raw).trim() !== String(cond.value ?? "").trim();
  else return null;
  return { skip: !run, input: String(cond.input) };
}

// A {{placeholder}} cannot reach inside an object, so each plain field of an agent_span answer is also bound on
// its own as `<output_name>_<field>` (see agent_span.js). That is what lets a later step use the answer, and what
// `run_if` reads to choose between steps.
const flattenAnswer = agentSpan.flattenAnswer;

// Every extract / agent_span answer output_name, nested bodies included. `withPrivate` also lists a
// clipboard_read's name: it must survive a pause (server.js carries it across) but is never reported
// to the caller, because the clipboard may hold anything the person copied.
function declaredOutputNames(steps, withPrivate = false) {
  const names = [];
  const walk = (list) => {
    for (const s of Array.isArray(list) ? list : []) {
      if (!s || typeof s !== "object") continue;
      if (s.type === "extract" && s.output_name) names.push(String(s.output_name));
      if (s.type === "agent_span" && s.answer && s.answer.output_name) names.push(String(s.answer.output_name));
      if (withPrivate && s.type === "clipboard_read" && s.output_name) names.push(String(s.output_name));
      walk(s.steps);
      if (s.for_each) walk(s.for_each.steps);
      if (s.branch) walk(s.branch.steps);
    }
  };
  walk(steps);
  return names;
}

// The values this run read off the page, by name: every extract step's output_name (nested bodies
// included) that now holds a value. A name no step produced is simply absent.
function collectOutputs(steps, inputs) {
  const names = declaredOutputNames(steps);
  const out = {};
  for (const n of names) if (inputs && inputs[n] !== undefined) out[n] = inputs[n];
  return out;
}

// Auth-failure detection — login redirect or session-expired page heuristics. A page that is a
// sign-in page by name (/login, /signin, /session-expired) is a failure on its own. A sign-in hop
// (/auth, /oauth2, /sso, /logout) is also an ordinary in-app page (/settings/auth), so it counts
// only with a second piece of evidence: a password box, or a sign-in title. The words are shared
// with the recorder and the sign-in ladder (login_paths.js).
const AUTH_FAILURE_TITLE_RE = /sign\s*in|log\s*in|session\s*expired|authentication\s*required/i;

// A skill can legitimately record a login page as an ordinary step — a demo app's /login form
// the workflow itself fills in. The heuristics above can't tell that apart from a session that
// died, and getting it wrong is expensive twice over: the step loses its whole Tier 1-4 recovery
// cascade (run.js short-circuits straight to stepFailure), and the user is told their saved
// sign-in expired for an app the failing step never touched. A URL the recording deliberately
// navigated to is not a redirect, so it is not a session expiry.
function _isRecordedUrl(steps, url) {
  if (!Array.isArray(steps) || !url) return false;
  const bare = (u) => String(u).split("#")[0].split("?")[0].replace(/\/$/, "");
  const live = bare(url);
  return steps.some((s) => s && s.type === "navigate" && s.url && bare(s.url) === live);
}

// The recording saw THIS step land here (its own url_pattern evidence, build.py: a click's navigation): a sign-in
// page or a "you are signed out" message at that address is the step's result ("Log out"), never a dead session.
// Scoped to the one step, so an earlier step that lands on sign-in is still a session that expired (WF-1 Leg B).
function landedAsRecorded(step, page) {
  let url = "";
  try { url = page.url(); } catch (_) { return false; }
  const checks = (step && step.validation && step.validation.assertions) || [];
  return checks.some((a) => {
    if (!a || a.type !== "url_pattern" || !a.target || String(a.target).startsWith("#")) return false;
    try { return new RegExp(a.target).test(url); } catch (_) { return false; }
  });
}

// True when the page is on a website no address in the plan names: a signed-out visitor bounced to a marketing site
// (mail.google.com to workspace.google.com) shows no sign-in path, title or password box. Whole hosts are compared.
function _onUnrecordedHost(steps, url) {
  const live = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(String(url || ""));
  if (!live) return false;
  const recorded = String(JSON.stringify(steps || []))
    .replace(/\\/g, "") // url_pattern targets are regular expressions, so their dots arrive escaped
    .match(/https?:\/\/(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?/gi);
  if (!recorded) return false;
  return !recorded.some((u) => u.replace(/^https?:\/\/(?:www\.)?/i, "").toLowerCase() === live[1].toLowerCase());
}

// Asked only about a run that has already failed at a step.
async function isAuthFailure(page, steps, step = null) {
  const url = page.url();
  if (_isRecordedUrl(steps, url)) return false;
  if (step && landedAsRecorded(step, page)) return false;
  // Another address alone is not enough (an app may move between its own hosts): the page must also offer a sign-in.
  if (_onUnrecordedHost(steps, url)) {
    try {
      if ((await countOn(page.locator('a:has-text("Sign in"), button:has-text("Sign in")'))) > 0) return true;
    } catch (_) {}
  }
  const pathname = pathOf(url);
  if (SIGN_IN_PAGE_RE.test(pathname)) return true;
  let titled = false;
  try {
    titled = AUTH_FAILURE_TITLE_RE.test(await page.title());
  } catch (_) {}
  if (titled) return true;
  const hop = SSO_HOP_RE.test(pathname);
  // Any other address ("/" showing a sign-in form after a bounce, WF-15 F1): a visible password box counts only
  // when no step of this plan types into one, so a workflow that signs in on its own is never read as expired.
  if (!hop && planTypesPassword(steps)) return false;
  try {
    if (!((await countOn(page.locator(hop ? "input[type=password]" : "input[type=password]:visible"))) > 0)) return false;
    // A popup's password box that approves one action (a payment) says nothing about the sign-in.
    const popup = hop ? null : await popupInTheWay(page, step || {}, {});
    return !(popup && popup.password && !asksToSignIn(popup));
  } catch (_) {
    return false; // can't tell: an address alone is not proof the session died
  }
}

// The popup asking the person to sign in again that stopped this step, or null. Not when the workflow signs in by itself,
// nor when the person answered this popup before (that answer is used instead).
async function signInPopup(ctx, state, steps, step, page) {
  if (planTypesPassword(steps)) return null;
  const popup = await popupInTheWay(page, step, state.inputs);
  if (!asksToSignIn(popup)) return null;
  return ctx.popupAnswers && popupMemory.match(ctx.popupAnswers, await observeDialog(page, ctx)) ? null : popup;
}

// The same address, its query (often the record) included. Only a slash at the end of the path makes no difference.
function sameAddress(a, b) {
  const whole = (u) => { const { origin, pathname, search, hash } = new URL(u); return origin + pathname.replace(/\/$/, "") + search + hash; };
  try { return whole(a) === whole(b); } catch (_) { return false; }
}

// After a sign-in on the login page, can the run open the stopped page's address again and go on at step `i`? Only when
// nothing before it did more than open that very address and look: a click or another address may have set something the
// site keeps for the old sign-in (the chosen client), and anything typed is gone.
function addressHoldsTheStep(steps, i, page, inputs) {
  return steps.slice(0, i).every((s) => ["wait", "wait_until", "scroll", "extract", "screenshot"].includes(s.type)
    || (s.type === "navigate" && sameAddress(interpolate(String(s.url || ""), inputs || {}), page.url())));
}

// Does any step of this plan (nested bodies included) act on a password box, as recorded?
function planTypesPassword(steps) {
  return (Array.isArray(steps) ? steps : []).some((s) => s && typeof s === "object" && (
    String(asObject(asObject(s.identity_bundle).fingerprint).input_type || "").toLowerCase() === "password"
    || planTypesPassword(s.steps) || planTypesPassword(s.for_each && s.for_each.steps)
    || planTypesPassword(s.branch && s.branch.steps)));
}

module.exports = {
  addressHoldsTheStep,
  sameAddress,
  requestOnlyWeak, // exported for tests only
  waitForPageToAnswer,
  spanBeforeIrreversible,
  scheduleRefusal,
  markPick,
  mayAskPerson,
  askWhichOption,
  askWhichElement,
  missingStepSkipped,
  takePickNote,
  elementChangedMessage,
  uploadFileName,
  MAX_AGENT_SPANS_PER_RUN,
  NOOP_STEP_TYPES,
  NAVIGATION_STEP_TYPES,
  resolveLaterProofs,
  appendRecoveryEvent,
  interpolate,
  resolveUploadPaths,
  extractZipOnce,
  enrichStepsWithRecovery,
  applyStepOverrides,
  executeStep,
  uniqueDownloadName,
  sweepOldRuns,
  runPlan,
  stepFailure,
  detectFault,
  countSurface,
  askAboutBlockingPopup,
  dismissNativeQuestions,
  noteTypedBox,
  checkTypedBoxes,
  typedRecheckKeys,
  parkAndRecheck,
  runIfDecision,
  collectOutputs,
  declaredOutputNames,
  flattenAnswer,
  checkRetryBudget,
  clearRetryBudget,
  mapErrorToCode,
  isAuthFailure,
  verifyStep,
  gateLocator,
  a11yRecoveryName,
  capturePreStepSignature,
  hasRequiredAssertion,
  needsStateChangedBaseline,
  recoverWithSelector,
  recoverStep,
  layer1Ladder,
  probePresent,
  validateOverrideSelector,
  stepAssertions,
  rootCandidates,
  frameScopedInventory,
};
