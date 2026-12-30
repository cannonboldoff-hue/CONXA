"use strict";
// The planned pauses: agent span, proof still running, popup decision, test guard and hand-over. Each parks the page and asks.

const { appendRecoveryEvent, dismissNativeQuestions } = require("../../run");
const agentSpanMod = require("../../runs/agent_span"); // Engine v2 C4: the agent_span step (rounds are driven below)
const { closeExtraTabs } = require("../../page/tabs");
const { buildForkRequest } = require("../../popups/fork_pause");
const proofMod = require("../../proof/proof");
const handoverMod = require("../../runs/handover");
const HANDOVER_PARK_TTL_MS = handoverMod.HANDOVER_PARK_TTL_MS;
const { PARK_TTL_MS, PROOF_PARK_TTL_MS } = require("../settings");
const { log } = require("../logger");
const { _unansweredNativeBoxes, _discardPark } = require("../parks");
const { _handleTool } = require("../reenter");
const { GO_ON, parkPage } = require("./end");

async function paused(r, runErr) {
  const { args } = r;
  // Engine v2 C4: an agent_span reached for the first time. A PLANNED pause, parked like the other pauses
  // in this file (same park shape, TTL and fingerprint), carrying the span's state (budget used, the element list
  // the agent is answering) so each later call can be checked against it. No recovery state, no retry budget.
  if (runErr.spanPause) {
    const _spanPage = runErr.page || r.page;
    await parkPage(r, _spanPage, { ttlMs: PARK_TTL_MS, onExpire: () => { _discardPark(r.parkKey, "ttl"); } },
      { spanStepIndex: runErr.stepIndex, spanState: runErr.span });
    await closeExtraTabs(r.openedTabs, _spanPage);
    appendRecoveryEvent({ event: "span_park_created", slug: r.primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: PARK_TTL_MS });
    log("info", "span_park_created", { run_id: r.runId, skill: r.primary.entry.slug, step_index: runErr.stepIndex });
    r.runTracker.emit("park_created", { si: runErr.stepIndex, kind: "span" });
    const spanResp = await agentSpanMod.buildSpanRequest(_spanPage, runErr.step, runErr.stepIndex, runErr.span, { inputs: r.primary.inputs });
    if (spanResp && Array.isArray(spanResp.content)) {
      spanResp.content.push({ type: "text", text: `(run_id: ${r.runId})` });
    }
    return spanResp;
  }

  // Proof of Done: the work this step started was still running when the call ran out of time. Park the live page
  // (same shape as the guard pause) and say so honestly: "Submitted", not "Done", and not a failure. Calling
  // execute_skill again with the same resume_from re-checks the step; nothing is repeated.
  if (runErr.proofPause) {
    const _proofPage = runErr.page || r.page;
    await parkPage(r, _proofPage, { ttlMs: PROOF_PARK_TTL_MS, pauseRunId: false, onExpire: () => { _discardPark(r.parkKey, "ttl"); } },
      { proofStepIndex: runErr.stepIndex, proofRecheck: runErr.recheck || null });
    await closeExtraTabs(r.openedTabs, _proofPage);
    appendRecoveryEvent({ event: "proof_park_created", slug: r.primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: PROOF_PARK_TTL_MS });
    log("info", "proof_park_created", { run_id: r.runId, skill: r.primary.entry.slug, step_index: runErr.stepIndex, still_showing: runErr.evidence || null, open_requests: runErr.openRequests || [] });
    r.runTracker.emit("park_created", { si: runErr.stepIndex, kind: "proof" });
    r.runTracker.emit("wf_ok", { dur: Date.now() - r.wfStartAt, tot: r.resolved.reduce((n, r) => n + r.steps.length, 0), rec: r.totalRecovered, oc: "submitted" });
    const waitIntent = (runErr.step && (runErr.step.intent || runErr.step.type)) || `step ${runErr.stepIndex + 1}`;
    const waitSteps = [...r.proofSteps, ...((runErr.proof && runErr.proof.steps) || [])].slice(0, 200);
    return {
      content: [{ type: "text", text:
        `${proofMod.leadWord("submitted")} "${waitIntent}" (step ${runErr.stepIndex + 1}) is still running in the app` +
        `${runErr.evidence ? `: ${runErr.evidence}` : ""}. It has not finished yet, so I can't say it worked. Nothing was repeated. ` +
        `Call execute_skill again for "${r.primary.entry.slug}" with resume_from: ${runErr.stepIndex} to check on it. (run_id: ${r.runId})` }],
      structuredContent: { outcome: "submitted", resume_from: runErr.stepIndex, steps: waitSteps },
      _meta: { "conxa/proof_wait": { run_id: r.runId, step_index: runErr.stepIndex } },
    };
  }

  // Outcome fork: the popup needs a person's decision. A PLANNED pause, parked exactly like the
  // agent_span one above (same park shape, TTL and fingerprint), with the valid choices stored on
  // the park so the answer can be checked against what was actually offered. No recovery state,
  // no retry budget -- nothing has been clicked.
  if (runErr.forkPause) {
    const _forkPage = runErr.page || r.page;
    // The page's own OK/Cancel box (BUILD-106 (1)) stays open across the pause: its Dialog rides on the park and is
    // answered on resume. With no answer in time it is answered Cancel, never OK, and the run ends "couldn't confirm".
    const _nativeBox = !!(runErr.info && runErr.info.native);
    _unansweredNativeBoxes.delete(r.parkKey);
    const onExpire = () => {
      if (!_nativeBox) { _discardPark(r.parkKey, "ttl"); return; }
      _unansweredNativeBoxes.set(r.parkKey, runErr.stepIndex);
      appendRecoveryEvent({ event: "native_box_unanswered", slug: r.primary.entry.slug, step_index: runErr.stepIndex, outcome: "couldnt_confirm" });
      dismissNativeQuestions(r.dialogQueue).finally(() => _discardPark(r.parkKey, "ttl"));
    };
    // A page behind an open OK/Cancel box cannot answer: nothing is read off it (the fork resume never compares it).
    await parkPage(r, _forkPage, { ttlMs: PARK_TTL_MS, onExpire, fingerprint: !_nativeBox }, {
      forkStepIndex: runErr.stepIndex,
      forkChoices: (runErr.info.choices || []).map((c) => c.id), forkInfo: runErr.info, stateBaseline: runErr.stateBaseline || null,
      ...(_nativeBox ? { dialogQueue: r.dialogQueue } : {}) });
    await closeExtraTabs(r.openedTabs, _forkPage);
    appendRecoveryEvent({ event: "fork_park_created", slug: r.primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: PARK_TTL_MS });
    log("info", "fork_park_created", { run_id: r.runId, skill: r.primary.entry.slug, step_index: runErr.stepIndex });
    r.runTracker.emit("park_created", { si: runErr.stepIndex, kind: "fork" });
    const _man = r.primary.entry.manifest || {};
    const forkResp = await buildForkRequest(_forkPage, runErr.stepIndex, runErr.info, {
      workflow: _man.name || r.primary.entry.slug,
      goal: _man.description || "",
    });
    if (forkResp && Array.isArray(forkResp.content)) {
      forkResp.content.push({ type: "text", text: `(run_id: ${r.runId})` });
    }
    return forkResp;
  }

  // RT-9: the test guard reached a step that can't be undone. Park the live page exactly like
  // the agent_span pause above (same park shape, same TTL, same fingerprint) and tell the caller
  // what it is about to do — no recovery state, no retry budget, nothing sent yet.
  if (runErr.guardPause) {
    const _guardPage = runErr.page || r.page;
    await parkPage(r, _guardPage, { ttlMs: PARK_TTL_MS, onExpire: () => { _discardPark(r.parkKey, "ttl"); } },
      { guardStepIndex: runErr.stepIndex, loopCursor: runErr.loop || null });
    appendRecoveryEvent({ event: "guard_park_created", slug: r.primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: PARK_TTL_MS });
    log("info", "guard_park_created", { run_id: r.runId, skill: r.primary.entry.slug, step_index: runErr.stepIndex });
    r.runTracker.emit("park_created", { si: runErr.stepIndex, kind: "guard" });
    const guardIntent = (runErr.step && (runErr.step.intent || runErr.step.type)) || `step ${runErr.stepIndex + 1}`;
    if (runErr.stopBefore) {
      return {
        content: [{ type: "text", text: `Stopped before "${guardIntent}" (step ${runErr.stepIndex + 1}), as asked. (run_id: ${r.runId})` }],
        _meta: { "conxa/stopped_at": { step_index: runErr.stepIndex, step_intent: guardIntent, run_id: r.runId } },
      };
    }
    return {
      content: [{
        type: "text",
        text: `Paused before "${guardIntent}" (step ${runErr.stepIndex + 1}), which can't be undone. ` +
          `${runErr.remaining} step(s) from here on can't be undone. Call execute_skill again with resume_from = ${runErr.stepIndex} and ` +
          `_guard_release = true to run them for real, or stop here. (run_id: ${r.runId})`,
      }],
      _meta: { "conxa/guard": { step_index: runErr.stepIndex, step_intent: guardIntent, remaining_irreversible: runErr.remaining, run_id: r.runId } },
    };
  }

  // EXEC-21 (hand-over shape): reached this step for the first time (not a resume) and the
  // in-call wait (handover.HANDOVER_INCALL_MS) already expired without the person
  // signalling — see handover.js's header. Park the live page like agent_span above, but
  // with three deliberate differences: the host lock is RELEASED (not held) for the length
  // of the pause, since a human-scale wait would otherwise starve every sibling run
  // touching the same platform (re-acquired in server/execute/locks.js, on resume, gated on hostRelease being
  // null); extra tabs are NOT closed, since the person may be mid-flow in a popup (a
  // 2FA/OAuth window, a document viewer); and the armed banner/file/http signal sources
  // run/step/pauses.js already set up are kept alive on the park — the moment ANY of them fires, this
  // process resumes the run ITSELF, with no further agent call needed, the same way the
  // `skill_` prefix shortcut in server/handle_tool.js calls back into `_handleTool` directly.
  if (runErr.handoverPause) {
    const _handoverPage = runErr.page || r.page;
    const onExpire = () => {
      if (runErr.armed) runErr.armed.disarm().catch(() => {});
      _discardPark(r.parkKey, "ttl");
    };
    await parkPage(r, _handoverPage, { ttlMs: HANDOVER_PARK_TTL_MS, onExpire, releaseLock: true },
      { handoverStepIndex: runErr.stepIndex, didStep: !!(runErr.step && runErr.step.byHand), armed: runErr.armed });
    appendRecoveryEvent({ event: "handover_park_created", slug: r.primary.entry.slug, step_index: runErr.stepIndex, ttl_ms: HANDOVER_PARK_TTL_MS });
    log("info", "handover_park_created", { run_id: r.runId, skill: r.primary.entry.slug, step_index: runErr.stepIndex });
    r.runTracker.emit("park_created", { si: runErr.stepIndex, kind: "handover" });

    if (runErr.armed) {
      // Fire-and-forget: whenever the person signals (possibly minutes or hours from now,
      // long after this call has returned), resume the run through the exact same path an
      // agent's own resume_from call would take (_resumeHandoverStep, server/execute/resume_handover.js) — no separate
      // "internal resume" code path to keep in sync with the external one.
      runErr.armed.signal.then((via) => {
        log("info", "handover_signalled", { skill: r.primary.entry.slug, step_index: runErr.stepIndex, via });
        _handleTool("execute_skill", {
          skill: r.primary.entry.slug,
          workspace_id: r.primary.entry.workspace_id,
          resume_from: runErr.stepIndex,
          // Same run id: the result of this self-run is then readable under the id the caller holds.
          _run_id: r.runId,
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
      runId: r.runId,
      httpPort: runErr.armed && runErr.armed.httpPort,
      token: runErr.armed && runErr.armed.token,
      cmdFile: runErr.armed && runErr.armed.cmdFile,
    });
    return handoverResp;
  }
  return GO_ON;
}

module.exports = { paused };
