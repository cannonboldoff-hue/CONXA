"use strict";
// Doing a step by hand and repeating what a person did on an earlier run.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const learnedSteps = require("../popups/learned_steps");
const { asArray } = require("../step_utils");
const { stepKeyOf } = require("./step_info");
const { observeDialog } = require("./page_watch");
const { mayHandOver, waitForPerson } = require("./ask_person");
const { confirmForkDialogClosed } = require("./popup_controls");

// The person did something on the page, or it was done again from memory. The plan does not show what it was, so a run
// that needs a new sign-in never starts over after it: it could be done twice (server/execute/sign_in_lost.js). Holds the ids of the learned
// steps done so far; it travels with the inputs over every pause, so none that cannot be undone is done again after one.
const byHandNow = (state, id) => { state.inputs.__by_hand = [...asArray(state.inputs.__by_hand), ...(id ? [id] : [])]; };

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
    for (let j = 0; j < own.length; j++) await ctx.executeOneStep(ctx, state, own, j);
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

module.exports = {
  byHandNow,
  runLearned,
  stepDoneByHand,
};
