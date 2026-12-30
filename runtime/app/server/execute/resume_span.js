"use strict";
// Resuming an agent_span pause: one of the agent's actions on the parked page per call.

const { appendRecoveryEvent } = require("../../run");
const agentSpanMod = require("../../runs/agent_span"); // Engine v2 C4: the agent_span step (rounds are driven below)
const _getParkedRecovery    = require("../../recovery/recovery_park").getParked;
const _setParkedRecovery    = require("../../recovery/recovery_park").setParked;
const { PARK_TTL_MS } = require("../settings");
const { _discardPark } = require("../parks");
const { err } = require("../replies");
const { GO_ON, endEarly } = require("./end");

async function resumeSpan(r) {
  // Engine v2 C4: resuming an agent_span pause. The agent's nomination is checked and carried out on the
  // PARKED page (agent_span.js::applyRound), one action per call. Not done yet: the park stays and a fresh
  // request goes back. Done: the park is adopted and `__agent_span_done_<i>` lets run/step/pauses.js step past the span.
  // Failed (budget, gave up, too many refusals, no usable answer): the run ends with a typed reason.
  // It is not gated on _effAgentEnabled and never touches recovery_stage / retry_budget.
  r.resumeSpanStep = r.resolved.length === 1 && r.primary.isResume
    && r.primary.steps[r.primary.resumeFrom] && r.primary.steps[r.primary.resumeFrom].type === "agent_span";
  if (r.resumeSpanStep) {
    const spanDef = r.primary.steps[r.primary.resumeFrom];
    const spanPark = _getParkedRecovery(r.parkKey);
    const _endEarly = async (fc) => {
      r.runTracker.emit("wf_fail", { dur: Date.now() - r.wfStartAt, fsi: r.primary.resumeFrom, fc });
      await endEarly(r); // see recovery_resume_refused in adopt_park.js: avoid a no-op double flush
    };
    if (!spanPark || !spanPark.spanState || spanPark.spanStepIndex !== r.primary.resumeFrom) {
      appendRecoveryEvent({ event: "span_resume_refused", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
      await _endEarly("span_resume_refused");
      return err(
        `The run waited too long for an answer at step ${r.primary.resumeFrom + 1}, so it ended there. ` +
        "Something may already have been done on the page while it waited, so check the app before you run it again."
      );
    }
    const round = await agentSpanMod.applyRound(
      spanPark.page, spanPark.spanState, r.primary.spanActions[String(r.primary.resumeFrom)], r.primary.inputs);
    if (round.kind === "done") {
      clearTimeout(spanPark.timer);
      _setParkedRecovery(r.parkKey, null);
      r.park = spanPark;
      r.primary.inputs[`__agent_span_done_${r.primary.resumeFrom}`] = true;
      if (round.bind) r.primary.inputs[`__agent_span_answer_${r.primary.resumeFrom}`] = round.answer === undefined ? null : round.answer;
      r.runTracker.emit("span_done", { si: r.primary.resumeFrom, n: spanPark.spanState.used });
    } else if (round.kind === "continue" || round.kind === "refused") {
      r.runTracker.emit("span_action", { si: r.primary.resumeFrom, ok: round.kind === "continue" ? 1 : 0, ...(round.needsConfirm ? { confirm: 1 } : {}) });
      clearTimeout(spanPark.timer);
      spanPark.timer = setTimeout(() => { _discardPark(r.parkKey, "ttl"); }, PARK_TTL_MS);
      if (spanPark.timer.unref) spanPark.timer.unref();
      const spanResp = await agentSpanMod.buildSpanRequest(spanPark.page, spanDef, r.primary.resumeFrom, spanPark.spanState,
        { ...(round.kind === "refused" ? { refused: round.reason } : { continued: true }), inputs: r.primary.inputs });
      if (round.needsConfirm && spanResp._meta && spanResp._meta["conxa/agent_span"]) spanResp._meta["conxa/agent_span"].needs_user_confirmation = round.label || "an action that looks irreversible";
      if (spanResp && Array.isArray(spanResp.content)) spanResp.content.push({ type: "text", text: `(run_id: ${r.runId})` });
      await endEarly(r, { receipt: false });
      return spanResp;
    } else {
      r.runTracker.emit("span_done", { si: r.primary.resumeFrom, n: spanPark.spanState.used, fc: round.code });
      await _discardPark(r.parkKey, `span_${round.code}`);
      await _endEarly(`agent_span_${round.code}`);
      return err(`Agent span at step ${r.primary.resumeFrom + 1} ended (${round.code}): ${round.message}`);
    }
  }
  return GO_ON;
}

module.exports = { resumeSpan };
