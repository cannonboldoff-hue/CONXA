"use strict";
// Preparing a plan's steps: recovery entries and an agent's overrides.

const { asObject, asArray, unique } = require("../step_utils");

// tab_open/tab_switch/popup are NOT here (see tabs.js): the tab switch they mark already
// happened via resolveStepPage() before executeStep() runs for any step, including these
// markers, so their own handlers really are empty — but they're declared explicitly below,
// not folded into this blanket list, so "no-op step type" isn't read as "nothing happens
// around this step" for the one category where something very much does.
const NOOP_STEP_TYPES = [
  "frame_enter", "frame_exit",
  // "upload_intent" (native-OS-file-picker provenance) never actually reaches this dispatch as
  // its own type in a real skill pack — skill_package_builder_saved_skill.py's
  // _saved_step_to_execution_step collapses it to type "upload" (real handler in files.js) at build
  // time, same value/selector. Kept here only as defensive dead code in case that collapsing
  // rule ever regresses; don't read it as "upload_intent uploads are a no-op" — they aren't.
  "upload_intent", "dialog_appeared",
  "file_chooser_opened", "clipboard_copy", "clipboard_paste",
  // dialog_accept/dialog_dismiss are NOT here — see their real handlers in dialogs.js. Without one,
  // a live alert/confirm/prompt during replay falls back to Playwright's own default (silent
  // auto-DISMISS), the opposite of what a recorded "accept" step expects.
];

// Recovery embedding

function enrichStepsWithRecovery(steps, recovery) {
  if (!Array.isArray(steps)) return steps;

  const recSteps = asArray(recovery && recovery.steps);
  return steps.map((step, idx) => {
    const rec = recSteps.find(item => Number(item && item.step_id) === idx + 1);
    if (!rec) return step;

    const selectorContext = asObject(rec.selector_context);
    // `fallback.text_variants` and `selector_context.alternatives` are no longer emitted by the
    // builder (2026-09) and the `fallback_selectors` this used to synthesize from them had no
    // reader left once the fallback-selector walk was deleted from the cascade. `alternatives` is
    // still spread here rather than dropped, because a pack built before that change still
    // carries it and `candidates` IS live — `try_dismiss` steps read it (handlers/branches.js).
    const recCandidates = unique([
      selectorContext.primary,
      ...asArray(selectorContext.alternatives),
    ]);

    return {
      ...step,
      candidates: unique([...asArray(step.candidates), ...recCandidates]),
      anchors: asArray(rec.anchors).filter(anchor => anchor && typeof anchor.text === "string" && anchor.text.trim()),
      _intent: rec.intent || "",
      _visual_ref: rec.visual_ref || "",
      // Where this element sat on the page at recording time. The agent tier gets a ranked list
      // of what is on the page NOW; this is the only thing in the payload that says what changed.
      _recorded_context: asObject(rec.recorded_context),
      // Prose description written by the vision LLM at compile time (looked at 5 time-offset
      // frames around the action) — a plain-English caption alongside the short anchor phrases.
      _anchor_sentence: rec.anchor_sentence || "",
      // What the video model saw around this step, in words (replaces the recording-time
      // screenshot): { visible_target, screen_before, screen_after, purpose }. Read by
      // failure_response.js's videoContextBlock; empty on a pack that predates it.
      _video_context: asObject(rec.video_context),
      // BUILD-25 stage e: which part of the journey this step belongs to
      // (login/navigate/act/verify/cleanup), written by the compiler's
      // second-opinion pass. "" on any step the pass never ran on or didn't
      // label. Read by failure_response.js's phaseHintBlock.
      _phase: rec.phase || "",
    };
  });
}

// Agent-recovery overrides (Tier 3/4 closing edge)
//
// When the in-process cascade (T1/T2) is exhausted the runtime hands a structured recovery
// request to the MCP agent, which identifies the correct element and resumes with a corrected
// selector for the failing step. `step_overrides` is a map keyed by the 0-based step index
// (the same value passed as `resume_from`) → { candidate_index } or { selector }. We inject
// the chosen selector via the existing `_explicit_selector` channel so it flows through the
// normal string-mode path in withLocator — frame_chain, gating, and pacing are all preserved.
// This is the closing edge of the four-tier cascade: without it, T3/T4 can describe the fix
// but never apply it.
//
// `candidate_index` (Tier 3 reflection contract — browser-use-style nomination): the agent
// picks an entry from the ranked digest; `opts.resolveCandidateIndex(stepIdx, candIdx)` maps
// it to the derived selector captured when that digest was built. The mapping is looked up,
// never trusted blindly — the derived selector still goes through validateOverrideSelector's
// uniqueness-margin gate on resume, exactly like an explicit one.
const AGENT_VERDICT_KINDS = ["fault", "decision", "drift"];

function applyStepOverrides(steps, overrides, opts = {}) {
  if (!Array.isArray(steps) || !overrides || typeof overrides !== "object") return steps;
  const out = steps.slice();
  for (const [rawKey, rawVal] of Object.entries(overrides)) {
    const idx = Number(rawKey);
    if (!Number.isInteger(idx) || idx < 0 || idx >= out.length) continue;

    let selector = null;
    let patch = null;
    if (typeof rawVal === "string") {
      selector = rawVal;
    } else if (rawVal && typeof rawVal === "object") {
      if (typeof rawVal.selector === "string" && rawVal.selector.trim()) {
        selector = rawVal.selector;
      } else if (Number.isInteger(rawVal.candidate_index) && typeof opts.resolveCandidateIndex === "function") {
        selector = opts.resolveCandidateIndex(idx, rawVal.candidate_index);
      }

      // EXEC-49 P5 (G8): the agent's reading of what is wrong. Caution-only: it can end the run with
      // the agent's reason, it can never make the step do anything it would not otherwise do.
      const verdict = rawVal.verdict;
      if (verdict && typeof verdict === "object" && AGENT_VERDICT_KINDS.includes(verdict.kind)) {
        patch = { ...(patch || {}), _agent_verdict: { kind: verdict.kind, why: String(verdict.why || "").replace(/\s+/g, " ").trim().slice(0, 200) } };
      }

    }

    if (typeof selector === "string" && selector.trim()) {
      patch = { ...(patch || {}), _explicit_selector: selector.trim() };
    }
    if (!patch) continue;
    out[idx] = { ...out[idx], ...patch, _agent_override: true };
  }
  return out;
}

module.exports = { NOOP_STEP_TYPES, enrichStepsWithRecovery, applyStepOverrides };
