"use strict";
// Proof of Done: what a step proved, deferred proofs and the goal check.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const { interpolate } = require("../interpolate");
const fork = require("../popups/fork");
const appKnowledge = require("../popups/app_knowledge");
const { DEADLINE_MARGIN_MS } = require("../proof/completion");
const proof = require("../proof/proof");
const effectProbes = require("../proof/effect_probes");
const { freshLook } = require("../proof/fresh_look");
const { runLooks, watchForWords } = require("../proof/result_probes");
const { asArray, asObject } = require("../step_utils");
const { resolveStep } = require("../resolution");
const { stepAssertions, verifyStep, hasRequiredAssertion } = require("../proof/assertions");
const { stepFailure, unconfirmedStop } = require("./failures");
const { uploadFileName, openedTabOf, FILE_SAVED, laterCheckOf } = require("./step_info");
const { landedAsRecorded } = require("./sign_in");

// How the app this page belongs to words progress, success and failure (learned from its recordings, shipped in
// app_knowledge.json). Empty when nothing is known: the English defaults then decide alone.
function appSignals(ctx, page) {
  try {
    return appKnowledge.signalsFor(ctx.appKnowledge, appKnowledge.hostOf(typeof page.url === "function" ? page.url() : ""));
  } catch (_) {
    return { progress: null, success: null, failure: null };
  }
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
  // A file pick the page keeps for a later press is proven by the box holding the files, read back (handlers/files.js). It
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

module.exports = {
  appSignals,
  emitVerifyResult,
  checkGoal,
  requestOnlyWeak,
  proveStep,
  settlePending,
  resolveLaterProofs,
};
