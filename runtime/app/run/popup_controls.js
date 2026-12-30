"use strict";
// Controls inside a popup: finding it, pressing a button, filling boxes and confirming it closed.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const { asArray } = require("../step_utils");
const { pollNegative } = require("../proof/assertions");
const { clickFirst } = require("../page/locators");
const { stepFailure } = require("./failures");
const { observeDialog } = require("./page_watch");
const { dismissNativeQuestions } = require("./native_box");

// Click a visible dialog button the PERSON chose by its label -- the unknown-popup path, where no
// compiled option exists to run. Scoped to the topmost open dialog and an exact accessible-name
// match, so a same-named button elsewhere on the page can never be hit. The label came from the
// live dialog inventory and was picked by a human, never by a model.
async function clickDialogButtonByLabel(page, label) {
  const dialogs = page.locator(DIALOG_SELECTOR);
  const button = dialogs.last().getByRole("button", { name: label, exact: true });
  await clickFirst(button, { timeout: 5000 });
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

module.exports = {
  clickDialogButtonByLabel,
  fillPopupFields,
  confirmForkDialogClosed,
  countSurface,
};
