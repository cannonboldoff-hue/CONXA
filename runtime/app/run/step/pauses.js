"use strict";
// The planned pauses a step is: a hand-over to a person, or a span the caller's agent carries out.

const { appendRecoveryEvent } = require("../../recovery/recovery_log");
const { classifyFault, faultMessage } = require("../../proof/fault_classify");
const { capturePreStepSignature } = require("../../proof/assertions");
const handover = require("../../runs/handover");
const agentSpan = require("../../runs/agent_span");
const { stepFailure } = require("../failures");
const { flattenAnswer } = require("../step_info");
const { MAX_AGENT_SPANS_PER_RUN, isConfirmOnlySpan } = require("../agent_span_rules");
const { probeFaults } = require("../faults");
const { waitForPerson } = require("../ask_person");
const { DONE, stepDone } = require("./done");

async function pauseStep(s) {
  const { ctx, state, steps, i, step, page } = s;
  // EXEC-21 (hand-over shape): a step the recording deliberately left for a PERSON, not the
  // agent — 2FA, a CAPTCHA, an e-signature. Like agent_span, this is a planned pause: no
  // selector, no identity_bundle, never reaches executeStep/HANDLERS or the recovery cascade.
  // Two speeds (see handover.js's header): most hand-overs finish inside HANDOVER_INCALL_MS and
  // never leave this function — the person clicks the in-page banner and execution just
  // continues in this same call. If they haven't by then, this throws a distinct non-recovery
  // signal (mirroring agent_span_pause) that server/execute/pauses.js parks the page on and returns a pause
  // response for; the SAME armed banner/file/http signals stay live on the parked page, so the
  // eventual resume is driven by the person's own click, not by another MCP call polling in.
  // A resumed call binds `__handover_done_<i>` into inputs (server/execute/resume_handover.js's resume path) after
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
      stepDone(state, step, revalidated);
      return DONE;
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
    // In-call wait expired — hand the still-armed signal sources to server/execute/pauses.js so it can park
    // the page and let the eventual resume drive itself; disarm() is NOT called here, the park
    // owns armed's lifetime until it resumes or discards.
    throw Object.assign(new Error("handover_pause"), { handoverPause: true, stepIndex: i, step, page, armed: waited.armed, dryRun: ctx.dryRun });
  }

  // Engine v2 C4: an author-placed span the caller's agent carries out, one action at a time (see
  // agent_span.js). It also does what the removed ai_review step did: with an `answer` it asks a question and
  // binds the structured reply. A planned pause beside handover: no selector, never reaches
  // executeStep/HANDLERS or the recovery cascade. server/execute/resume_span.js drives the rounds on the parked page and, when the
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
      stepDone(state, step, page);
      return DONE;
    }
    if (ctx.dryRun) {
      // A preview never lets an agent act on the page: the span is withheld, like a committing step.
      state.dryRunSkipped.push({ index: i, intent: step.intent || step.type });
      ctx.tracker.emit("dry_run_skip", { si: i });
      stepDone(state, step, page);
      return DONE;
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
      stepDone(state, step, page);
      return DONE;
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
}

module.exports = {
  pauseStep,
};
