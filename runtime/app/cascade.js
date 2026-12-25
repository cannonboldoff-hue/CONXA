"use strict";
// Recovery cascade seam, extracted from run.js: the Tier 1 deterministic ladder
// and the Tier 2 zero-token mechanisms (a11y re-probe, re-hover, dialog scope),
// each closing through a verified action re-run. LLM fires at Tier 3+ only
// (AGENTS.md Key Invariants) — nothing in this module performs network I/O
// (CI-guarded by check_recovery_purity.js).
//
// Every stage here obeys one rule: it never settles for an element that has not cleared the same
// uniqueness gate primary resolution uses. A stage either retries the recorded selector (after a wait,
// scroll, dismissal, hover or dialog scoping) or re-identifies through the matcher: by accessible name,
// or last, for a renamed element, by what surrounds it (recoverByLandmarks, EXEC-28). Stages
// that guessed a different element by text affinity and clicked `.first()` ungated used to live
// here and were deleted: a wrong click mutates the page before the agent tier ever sees it, so
// they lowered the ceiling of the tier behind them. Identity guessing now happens only where a
// wrong guess is caught before it acts.
const { classifyException, remedyFor } = require("./recovery");
const { appendRecoveryEvent } = require("./recovery_log");
const { SECONDARY_ACTION_TIMEOUT_MS, CAPTURE_PRESTEP, RECHECK_CAP_MS, RECOVERY_VERIFY_CAP_MS } = require("./run_config");
const { asObject, asArray, isNonIdempotent } = require("./step_utils");
const { rootCandidates, landmarkRole } = require("./resolution");
const { fingerprintName, stripKeyboardShortcutTail } = require("./accessible_name");
const { walkHoverChain } = require("./locators");
const { executeStep } = require("./handlers");
const { verifyStep, provesLanded, hasRequiredAssertion, capturePreStepSignature, signatureChanged } = require("./assertions");
const { dismissKnownOverlay, dismissInfoDialog } = require("./dismiss_patterns");
const learnedDismissals = require("./learned_dismissals");
const { evalOn, countOn } = require("./page_eval");
const { capture } = require("./page_geometry");
const pageScripts = require("./page_scripts");
const { recordOverlayObservation } = require("./overlay_capture");
const { isAskablePopup } = require("./fork");

const INTERACTIVE_STEP_TYPES = new Set([
  "click", "dblclick", "right_click", "repeat_click",
  "type", "fill", "focus", "select", "select_option",
  "set_checkbox", "set_radio", "date_pick",
  "drag_drop", "keyboard_shortcut", "upload",
]);

const DIALOG_CONTAINERS = ['[role="dialog"]', '[role="alertdialog"]', '[aria-modal="true"]', ".modal"];

// ── EXEC-24: the action guard ────────────────────────────────────────────────────────────────
//
// The cascade below is a sequence of RESOLUTION STRATEGIES, but it is also — and this is what
// went unaccounted for — a sequence of ACTIONS. Each stage dispatches a real input event, and
// nothing between two stages ever asked whether the previous one already changed the page. So a
// Submit whose confirmation renders slower than its own poll got clicked again by the next stage.
//
// The fix is the deterministic equivalent of what browser-use and computer-use buy with a model
// call per attempt (re-perceive, then decide): before RE-dispatching a non-idempotent action, ask
// for local evidence that the previous attempt already landed. Two sources, in order of strength:
//
//   1. the step's own post-condition — if every assertion holds, the step already succeeded;
//   2. the pre-step page signature — if the page moved, something happened and we must not
//      guess what, so the ladder stops and the agent tier gets the page as it actually is.
//
// Zero-token by construction: both are DOM arithmetic already computed elsewhere in the runtime.
function createActionGuard(step, { acted = false, signature = null, openedTab = null, sent = null } = {}) {
  return {
    // Did this step send data to the app since it began? Then a press that may have acted is never made again (PG-29).
    sent: typeof sent === "function" ? sent : () => false,
    openedTab, // the tab this step opens, for its checks (run.js::openedTabOf)
    // Only step types where a second dispatch duplicates an effect are guarded at all; a
    // fill/select/hover recovers exactly as aggressively as it always has.
    guarded: isNonIdempotent(step),
    // Whether an action for THIS step may already have been dispatched (the primary attempt
    // threw from inside the action callback, or succeeded and only its verify failed).
    acted,
    // Page signature captured before the step's first action — the "before" of the delta.
    signature,
    // Set once the guard stops the ladder; surfaced on the failure so the agent is told the
    // page may already reflect a recovery attempt.
    blocked: null,
  };
}

// Decide whether a re-dispatch is allowed. Returns "recovered" when the step turns out to have
// already succeeded, "blocked" when acting again would risk doubling an effect, "go" otherwise.
async function guardDecision(page, step, inputs, baseline, guard) {
  if (!guard || !guard.guarded || !guard.acted) return "go";

  const verdict = await verifyStep(page, step, inputs, baseline, null, { capMs: RECHECK_CAP_MS, openedTab: guard.openedTab });
  if (guard) guard.lastVerify = verdict; // run.js reports it (verify_result, proof) once recovery succeeds
  // An "address already asked for this" pass says nothing about whether the action landed.
  const results = verdict.results.filter(r => !r.unchanged);
  if (results.length) {
    // Post-conditions exist and ALL hold → the action landed; the earlier failure was a slow
    // render, not a broken step. Deliberately checks `results`, not `verdict.pass`: assertions
    // currently ship advisory-only, so `pass` stays true even when an advisory one fails.
    const held = results.every(r => r.ok);
    if (held && provesLanded({ pass: true, results }, baseline)) return "recovered";
    // A post-condition that does NOT hold is the author's own statement that the outcome did
    // not land — retry, exactly as before. This is the case test_recovery_verify.js pins.
    // ...except a step that cannot be undone: it may already have taken effect, and a second dispatch
    // would do it twice (WF-9: a "send" clicked 7 times). Stop and let the person look.
    if (step.destructive === true) {
      guard.blocked = "action-may-have-taken-effect";
      return "blocked";
    }
    if (!held && !guard.sent()) return "go";
  }

  // No post-condition to settle it, or only ones that would hold had the action done nothing. A page that moved after a possible dispatch is the only
  // evidence available, and it is ambiguous by nature — so treat it as "may already have acted"
  // and stop rather than clicking again to find out.
  const now = await capturePreStepSignature(page);
  // Asked after the page was read: a busy page reports its request only once it answers again.
  if (guard.sent() || signatureChanged(guard.signature, now)) {
    guard.blocked = "action-may-have-taken-effect";
    return "blocked";
  }
  return "go";
}

// The step as a stage searches for it, by other signals. The recorded signals go along: the recorded name may be in them
// only, and without it an element with other words would pass as "no name to compare" (resolution.js::recordedName).
function withSignals(step, signals) {
  const bundle = asObject(step.identity_bundle);
  const out = { ...step, _recorded_signals: asArray(bundle.signals), identity_bundle: { ...bundle, signals } };
  delete out._explicit_selector; // force the PRIMARY (matcher) path, not string mode
  return out;
}

// The single choke point where recovery re-runs a step's action. Closing the "recovered but
// unverified" gap lives here: when the step carries a required (enforced) post-condition, a
// successful action re-run is not enough — the post-condition must re-hold before recovery is
// allowed to report success. Steps with no required assertion are unaffected (no new false
// failures on non-consequential steps).
//
// MD-44: the retry looks for the step's own recorded identity through the scored matcher, like the first try. It never
// acts on "the one element this address matches": a general address matched one other link once the target was renamed.
// `container` narrows the search to `selector` inside an open dialog, scored the same way.
async function recoverWithSelector(page, step, inputs, selector, onSuccess, baseline = null, guard = null, container = "") {
  if (!selector) return false;
  const retry = container ? withSignals(step, [{ engine: "css", selector: `${container} ${selector}`, durability: 0.5 }]) : { ...step };
  delete retry._explicit_selector;
  const outcome = await dispatchReidentified(page, step, retry, inputs, baseline, guard);
  if (!outcome) {
    // Handed back so a watched run can ask; not once something was pressed, when the page has moved on.
    if (retry._doubt && !container && !(guard && guard.acted)) step._doubt = retry._doubt;
    return false;
  }
  if (retry._element_note) step._element_note = retry._element_note;
  if (onSuccess) onSuccess();
  return true;
}

// The accessible name recovery searches for: derived from the recorded fingerprint by the one shared
// function (accessible_name.js), so recovery, scoring and the compiler cannot disagree about it.
function a11yRecoveryName(fingerprint) {
  return fingerprintName(asObject(fingerprint));
}

async function recoverWithA11y(page, step, inputs, slug, stepIndex, tracker, baseline = null, guard = null) {
  const bundle = asObject(step.identity_bundle);
  const fingerprint = asObject(bundle.fingerprint);
  const role = String(fingerprint.role || "").trim();
  const name = a11yRecoveryName(fingerprint);
  if (!name) return false;

  // Re-probe by accessible name, but resolve THROUGH the pure matcher (fingerprint scoring +
  // strict uniqueness gate), never a raw `.first()` click. This is the architectural fix: a11y
  // recovery can no longer pick a wrong-but-name-matching node — a candidate must out-score the
  // recorded fingerprint and clear the uniqueness margin, exactly like primary resolution. We do
  // this by handing the matcher a synthetic bundle of the accessible-name signals while keeping
  // the recorded fingerprint + frame_chain so scoring and boundary context are unchanged.
  const signals = [];
  if (role) signals.push({ engine: "role", selector: `internal:role=${role}[name="${name}"]`, durability: 0.9 });
  signals.push({ engine: "text_based", selector: `internal:text="${name}"`, durability: 0.8 });

  const method = role ? "a11y:role" : "a11y:text";
  const a11yStep = withSignals(step, signals);

  const outcome = await dispatchReidentified(page, step, a11yStep, inputs, baseline, guard);
  if (!outcome) { if (a11yStep._doubt) step._doubt = a11yStep._doubt; return false; }
  if (a11yStep._element_note) step._element_note = a11yStep._element_note;
  const held = outcome === "already-held";
  appendRecoveryEvent({ event: "tier2_a11y", slug, step_index: stepIndex, recovery_method: held ? outcome : method });
  if (!held) tracker.emit("tier_ok", { si: stepIndex, tier: "tier2_a11y", sel: method });
  return true;
}

// The one dispatch of every stage: the pre-dispatch guard (EXEC-24: check BEFORE acting, not only after), the action,
// then the post-condition check.
// Returns "acted", "already-held" or false.
async function dispatchReidentified(page, step, syntheticStep, inputs, baseline, guard) {
  const decision = await guardDecision(page, step, inputs, baseline, guard);
  if (decision === "blocked") return false;
  if (decision === "recovered") return "already-held";
  try {
    await executeStep(page, syntheticStep, inputs);
    if (guard) guard.acted = true;
    if (hasRequiredAssertion(step)) {
      const verdict = await verifyStep(page, step, inputs, baseline, null, { capMs: RECOVERY_VERIFY_CAP_MS, openedTab: guard ? guard.openedTab : null });
      if (guard) guard.lastVerify = verdict;
      if (!verdict.pass) return false;
    }
    return "acted";
  } catch (err) {
    if (guard && err && err.mayHaveActed) guard.acted = true;
    if (guard && err && err.partlyDone) guard.blocked = "action-may-have-taken-effect"; // some of the presses were made
    return false;
  }
}

// EXEC-28: the recorded element is gone by every name it had (a relabelled button). Look at every element of the
// same kind and take one only if it still shares a landmark with the recording AND clears the same score and
// uniqueness margin as primary resolution (resolution.js::resolveStep, _landmark_recovery). Zero-token.
async function recoverByLandmarks(page, step, inputs, slug, stepIndex, tracker, baseline = null, guard = null) {
  const bundle = asObject(step.identity_bundle);
  const role = landmarkRole(asObject(bundle.fingerprint));
  if (!role || step.type === "drag_drop") return false;

  const landmarkStep = { ...withSignals(step, [{ engine: "role", selector: `internal:role=${role}`, durability: 0.5 }]), _landmark_recovery: true };

  const outcome = await dispatchReidentified(page, step, landmarkStep, inputs, baseline, guard);
  if (!outcome) { if (landmarkStep._doubt) step._doubt = landmarkStep._doubt; return false; }
  if (landmarkStep._element_note) step._element_note = landmarkStep._element_note;
  const held = outcome === "already-held";
  const method = held ? outcome : `landmark:${(landmarkStep._landmark_clues || []).join("+")}`;
  appendRecoveryEvent({ event: "tier2_landmark", slug, step_index: stepIndex, recovery_method: method });
  // "text_anchor" is the bucket the cloud dashboard already counts this kind of heal under.
  if (!held) tracker.emit("tier_ok", { si: stepIndex, tier: "text_anchor", sel: method });
  return true;
}

// The popup-box containers actually on screen. Searching inside one that is not there only waits out the time limit,
// once per container (BUILD-106 (3): 12-16 s of a click that did nothing). "Cannot tell" still searches it.
async function openDialogContainers(page, step, inputs) {
  const roots = await rootCandidates(page, step, inputs);
  const open = [];
  for (const container of DIALOG_CONTAINERS) {
    for (const root of roots) {
      let n = -1;
      try { n = await countOn(root.locator(`${container}:visible`)); } catch (_) { /* cannot tell */ }
      if (n !== 0) { open.push(container); break; }
    }
  }
  return open;
}

async function recoverWithDialogScope(page, step, inputs, slug, stepIndex, primarySelector, tracker, baseline = null, guard = null) {
  if (step.type !== "click" || !primarySelector) return false;

  for (const container of await openDialogContainers(page, step, inputs)) {
    const recovered = await recoverWithSelector(page, step, inputs, primarySelector, () => {
      appendRecoveryEvent({ event: "layer_recovered", layer: 3, slug, step_index: stepIndex, mode: "dialog" });
      tracker.emit("rec_ok", { si: stepIndex, sc: "selector" });
    }, baseline, guard, container);
    if (recovered) return true;
    if (guard && guard.blocked) return false;
  }

  return false;
}

// Layer 1 deterministic ladder: apply a single targeted remedy keyed off the exception class,
// then retry the primary selector once. Zero-token. Returns true if the retry succeeded.
async function layer1Ladder(page, step, inputs, slug, stepIndex, primarySelector, primaryErr, baseline = null, guard = null, runCtx = null) {
  const klass = classifyException(primaryErr);
  const remedy = remedyFor(klass);
  if (remedy === "descend-layer2") {
    // A verify-fail means the action itself already ran without throwing — the DOM is exactly
    // as it was when the post-condition check failed. Retrying the same primary selector here
    // would just re-run the identical action and re-fail the same check. Skip the single-remedy
    // L1 retry entirely and let the cascade fall through to L2's resolution-changing mechanisms
    // (a11y re-probe, re-hover, dialog scope) below, each of which re-verifies the
    // post-condition via recoverWithSelector before reporting success.
    return false;
  }
  try {
    if (remedy === "scroll-into-view" && primarySelector) {
      // Scroll within the step's own resolved frame, not blindly the top-level page — a
      // selector match at top level (if any) is a different element than the one that's
      // actually out of view inside the iframe. If the frame chain itself can't be resolved
      // there's nothing sensible to scroll; fall through and let the retry below surface the
      // real failure instead of scrolling the wrong document.
      const scrollRoots = await rootCandidates(page, step, inputs);
      if (scrollRoots.length) {
        await scrollRoots[0].locator(primarySelector).first().scrollIntoViewIfNeeded({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
      }
    } else if (remedy === "dismiss-overlay") {
      // A popup that is asking the person to CHOOSE (Replace / Keep both / Cancel, Discard / Keep
      // editing ...) is not in the way of the workflow, it is part of it -- and Escape, a generic
      // close button, or a learned dismissal would each quietly pick "cancel" on their behalf.
      // Refuse all three, say why, and leave the step failing as an INTERCEPTED click so it
      // escalates (Tier B / a person) instead of acting. Consent banners and plain close-me popups
      // are not decision dialogs and keep the zero-token known-pattern dismissal below.
      try {
        const live = await evalOn(page, pageScripts.dialogProbe);
        if (live && isAskablePopup(live)) {
          if (primaryErr) {
            primaryErr.unknownOverlay = true;
            primaryErr.decisionDialog = { title: live.title, buttons: (live.controls || []).map((c) => c.name || c.text).filter(Boolean) };
          }
          appendRecoveryEvent({ event: "tier1_dismiss_refused_decision_dialog", slug, step_index: stepIndex,
            title: live.title, buttons: (live.controls || []).map((c) => c.name || c.text).filter(Boolean) });
          return false;
        }
      } catch (_) {}
      // Historical remedy first, unchanged: Escape closes OS-style dialogs.
      // Not while a dialog holds something typed and unsaved: there Escape only raises "Your changes won't be saved",
      // a decision for the person (the same rule as try_dismiss).
      if ((await evalOn(page, pageScripts.typedDialogProbe).catch(() => false)) !== true) await page.keyboard.press("Escape").catch(() => {});
      // EXEC-5 known-pattern ladder: a never-recorded popup is usually built from one of a
      // few ubiquitous consent toolkits — try their cookie-accept / close affordances, each read before it is clicked, (plus anything
      // previously learned on THIS host) before giving up on Tier 1. Zero-token by
      // construction; reactive only (we got here because something actually intercepted).
      let dismissHit = null;
      try {
        const learned = learnedDismissals.selectorsFor(page.url());
        dismissHit = await dismissKnownOverlay(page, { learned });
        if (!dismissHit) {
          // A plain tour or tip window with one "got it" style button (EZ-44): no question, it is not a decision.
          const info = await dismissInfoDialog(page);
          if (info) dismissHit = { selectors: [], source: "info_dialog" };
        }
        if (dismissHit) {
          // Record every clicked candidate: the winning tail matters, and refreshing each
          // keeps the replay order stable for the next interception on this host.
          for (const selector of dismissHit.selectors) learnedDismissals.record(page.url(), selector);
          appendRecoveryEvent({ event: "tier1_dismiss_pattern", slug,
            step_index: stepIndex, pattern: dismissHit.selectors.join(" | "), source: dismissHit.source });
        } else if (primaryErr) {
          // EXEC-30: an INTERCEPTED failure that no known pattern could clear — flag it so the
          // agent tier's failure payload can say "this looks like an unrecognized overlay"
          // instead of a bare element-not-found, and offer the dismiss override.
          primaryErr.unknownOverlay = true;
        }
      } catch (_) {}
      // BUILD-26 stage (f): capture what covered the target, here — the one point the runtime
      // already knows something intercepted a click (an INTERCEPTED classification) — and on
      // the recovered-and-passed path too, not only on eventual failure. `_writeStudioEvidence`
      // (failure_response.js) only fires when the whole step ultimately fails, so this is the
      // only place a passing run's overlay ever gets written.
      if (runCtx && runCtx.dataDir && runCtx.runId) {
        try {
          const probe = await evalOn(page, pageScripts.overlayProbe);
          if (probe) {
            recordOverlayObservation({
              dataDir: runCtx.dataDir, runId: runCtx.runId, slug, stepIndex,
              probe, dismissed: !!dismissHit,
            });
          }
        } catch (_) {}
      }
    } else if (remedy === "wait-stable" || remedy === "wait-enabled") {
      await page.waitForTimeout(300);
    } else if (remedy === "wait-navigation") {
      // The timeout carried Playwright's in-flight-navigation signature — give the page a
      // real chance to finish loading before retrying, instead of L2's fixed 250ms wait.
      await page.waitForLoadState("domcontentloaded", { timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
    } else {
      return false; // re-resolve / retry-cascade handled by the broader cascade below
    }
  } catch (_) {
    return false;
  }
  const ok = await recoverWithSelector(page, step, inputs, primarySelector, () => {
    appendRecoveryEvent({ event: "layer1_ladder", slug, step_index: stepIndex, remedy });
  }, baseline, guard);
  return ok ? remedy : false;
}

async function recoverStep(page, step, inputs, slug, stepIndex, primarySelector, tracker, primaryErr = null, cancelCheck = null, baseline = null, guard = null, dialogQueue = null, runCtx = null) {
  // EXEC-29 — every stage below eventually touches the page (an `.evaluate()` a11y probe, a
  // fresh `resolveStep`, a plain `waitForTimeout`), and a renderer with an open native dialog
  // does not run any of that: Chromium blocks the whole tab, not just the action that triggered
  // the dialog. Re-resolving here is meaningless (there is nothing to observe) and unbounded
  // (see the individual call sites' own deadline seam, page_eval.js) — so recovery must never
  // even start while a dialog is pending. `verifyStep` already carries this same short-circuit
  // (`assertions.js`, channel `dialog_pending`); this is its recovery-side twin.
  if (dialogQueue && dialogQueue.length) {
    const pending = dialogQueue[0];
    let dialogType = "unknown", dialogMessage = "";
    try { dialogType = pending.type(); dialogMessage = pending.message(); } catch (_) {}
    if (primaryErr) {
      primaryErr.dialogPending = true;
      primaryErr.dialogPendingType = dialogType;
      primaryErr.dialogPendingMessage = dialogMessage;
    }
    appendRecoveryEvent({ event: "recovery_skipped_dialog_pending", slug, step_index: stepIndex, dialog_type: dialogType });
    tracker.emit("rec_halt", { si: stepIndex, why: "dialog_pending" });
    return false;
  }
  // Each Tier 1/2 stage is individually time-bounded, but the cascade as a whole can run for tens
  // of seconds. If the MCP client cancels mid-recovery (e.g. its request timed out), bail at the
  // next stage boundary instead of grinding through every remaining stage on a doomed run.
  const bail = () => { if (cancelCheck && cancelCheck()) throw Object.assign(new Error("Execution cancelled"), { cancelled: true }); };

  // EXEC-24 — a guard is always present so no stage has to null-check it. Callers that know
  // whether the primary attempt already dispatched (run.js) pass a seeded one.
  const g = guard || createActionGuard(step);
  // Once a stage refuses to re-dispatch, no later stage may act either: they differ only in HOW
  // they find an element, and the reason to stop is about the page, not the strategy.
  const stopped = () => !!g.blocked;
  // Single exit for "recovery did not heal this step". A destructive step logs its deliberate
  // no-guess stop HERE rather than before Layer 2, because it now runs the same-element half of
  // Layer 2 first — the halt is the outcome, not the entry condition. Deliberately does not set
  // g.blocked: that would make stopped() abort the very stages this change exists to allow.
  const fail = () => {
    if (step.destructive === true) {
      appendRecoveryEvent({ event: "destructive_recovery_halted", slug, step_index: stepIndex });
      tracker.emit("rec_halt", { si: stepIndex, why: "destructive" });
    }
    return false;
  };
  // RT-17b: each attempt's own time and outcome goes into the local run record, so a slow recovery shows which stage
  // spent it. Never throws past the stage: a logging failure must not change what recovery does.
  const timed = async (stage, run) => {
    const t0 = Date.now();
    let out = false;
    try { out = await run(); return out; }
    finally { appendRecoveryEvent({ event: "recovery_attempt", slug, step_index: stepIndex, stage, ok: !!out, duration_ms: Date.now() - t0, ...(g.blocked ? { blocked: g.blocked } : {}) }); }
  };

  // Layer 1 — deterministic exception ladder (targeted single remedy).
  // (Alternate-signal recovery is inherent: resolveStep already walks all bundle signals in
  // durability order, so there is no separate legacy compiled-selector tier.)
  const l1 = await timed("layer1", () => layer1Ladder(page, step, inputs, slug, stepIndex, primarySelector, primaryErr, baseline, g, runCtx));
  if (l1) {
    tracker.emit("tier_ok", { si: stepIndex, tier: "layer1", sel: l1 });
    return { tier: "L1", method: l1 };
  }
  if (stopped()) return fail();

  // EXEC-24 / the failure model's "no guess on irreversible actions" rule. The line is
  // RE-IDENTIFICATION, not tier: a destructive step (pay / delete / submit — flagged at compile
  // time) may retry the SAME element under different timing or a narrower scope, but must never
  // be re-resolved to a different one. Acting on the wrong row is the failure this exists to
  // prevent; waiting 250ms longer is not.
  //
  // This used to halt the whole cascade here, which was correct when the stages below still
  // included a fallback-selector walk and a fuzzy text match — both picked a different element.
  // Those were deleted (see the dialog-scope comment below), and what remains splits cleanly:
  // recoverWithA11y re-probes by accessible name and CAN land on a different node, so it stays
  // blocked; transient / re-hover / dialog-scope all re-try the recorded element itself and cannot,
  // which makes them identical in kind to the L1 retry a destructive step already gets. Blocking
  // those while allowing L1 was an accident of where the gate sat, not a safety property.
  //
  // Failing the step is still terminal for the agent: run.js marks any unhealed destructive step
  // `destructiveHalt`, which keeps it out of server.js's recovery park — a step_overrides
  // candidate pick is re-identification by another name.
  if (step.destructive === true) {
    appendRecoveryEvent({ event: "destructive_reidentify_skipped", slug, step_index: stepIndex });
    tracker.emit("rec_skip", { si: stepIndex, why: "destructive" });
  } else if (primaryErr && primaryErr.verifyFail) {
    // The element was found and acted on; only its result check failed. Searching for it again by name lands on it
    // again, which the retry below already does (BUILD-106 (3)).
    appendRecoveryEvent({ event: "stage_skipped", slug, step_index: stepIndex, stage: "a11y", reason: "element-found" });
  } else {
    bail();
    if (await timed("a11y", () => recoverWithA11y(page, step, inputs, slug, stepIndex, tracker, baseline, g))) return { tier: "L2", method: "a11y" };
    if (stopped()) return fail();
  }

  bail();
  if (await timed("transient", async () => {
    await page.waitForTimeout(250).catch(() => {}); // page/context/browser may have closed mid-recovery
    return recoverWithSelector(page, step, inputs, primarySelector, () => {
      appendRecoveryEvent({ event: "transient_recovered", slug, step_index: stepIndex });
    }, baseline, g);
  })) return { tier: "L2", method: "transient" };
  if (stopped()) return fail();

  // Layer 2 — re-hover-then-retry (menu reveals), then dialog scoping.
  if (asArray(asObject(step.handler_hints).hover_chain).length) {
    bail();
    if (await timed("rehover", async () => {
      await walkHoverChain(page, step, inputs);
      return recoverWithSelector(page, step, inputs, primarySelector, () => {
        appendRecoveryEvent({ event: "layer2_rehover", slug, step_index: stepIndex });
      }, baseline, g);
    })) return { tier: "L2", method: "rehover" };
    if (stopped()) return fail();
  }

  // Dialog scope is the one stage that changes where we look: it re-searches the SAME primary selector inside an open dialog
  // container, through the same scored matcher, and only when the page-wide look settled on no element: once it did
  // (covered, or pressed and not confirmed), a match inside a dialog is another element (MD-44). The two stages that used to follow it
  // (a fallback-selector walk and a fuzzy text match) were deleted — both picked a *different*
  // element by text affinity and clicked `.first()` with no uniqueness gate, which is the one
  // thing recovery must not do. Their upside is covered by the agent tier, which reasons over a
  // ranked digest and has its pick re-verified; their downside was unique to them, because a
  // wrong click mutates the page before the agent tier ever sees it, and no later tier can undo
  // that. Identity guessing belongs where a wrong guess is caught, not where it is dispatched.
  bail();
  const foundOnPage = primaryErr && !primaryErr.resolveMiss && !primaryErr.ambiguous;
  if (!foundOnPage && await timed("dialog", () => recoverWithDialogScope(page, step, inputs, slug, stepIndex, primarySelector, tracker, baseline, g))) {
    return { tier: "L2", method: "dialog" };
  }
  if (stopped()) return fail();

  // Last, so every stage that looks for the recorded element itself has had its turn. Only for an element that was
  // not found at all (never an ambiguous match, a failed check or a blocked click), and never for a step that
  // cannot be undone.
  if (step.destructive !== true && primaryErr && primaryErr.resolveMiss) {
    bail();
    if (await timed("landmark", () => recoverByLandmarks(page, step, inputs, slug, stepIndex, tracker, baseline, g))) {
      return { tier: "L2", method: "landmark" };
    }
  }
  return fail();
}

async function maybeCapturePreStep(page, step) {
  if (!INTERACTIVE_STEP_TYPES.has(step.type) || !CAPTURE_PRESTEP) return null;
  return capture(page, { type: "jpeg", quality: 70, timeout: 1000 });
}

module.exports = {
  createActionGuard,
  guardDecision,
  recoverWithSelector,
  a11yRecoveryName,
  stripKeyboardShortcutTail,
  recoverWithA11y,
  recoverByLandmarks,
  landmarkRole,
  recoverWithDialogScope,
  layer1Ladder,
  recoverStep,
  maybeCapturePreStep,
};
