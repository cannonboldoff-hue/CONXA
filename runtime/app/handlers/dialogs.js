"use strict";
// The browser's own dialogs: draining, answering and their step handlers.

const pageScripts = require("../page_scripts");
const { interpolate } = require("../interpolate");
const { evalOn } = require("../page/page_eval");
const { DIALOG_WAIT_TIMEOUT_MS } = require("../run_config");
const { pollPositive } = require("../proof/assertions");
const { HANDLERS } = require("./table");

// Recorded as { type: "alert"|"confirm"|"prompt", message, value } — the recorder holds the
// native dialog open instead of auto-accepting it, asks the Studio to show it to the human in
// a modal, and records their real choice (accept/dismiss) and, for a prompt, their typed answer
// as `value` (see session.py::_on_dialog + _drain_js_dialog_sync). server/execute/listeners.js's
// `page.on("dialog", ...)` listener is what feeds ctx.dialogQueue at replay time; without it
// this queue never fills and these steps silently no-op below.
async function _drainDialogQueue(ctx) {
  const queue = ctx && ctx.dialogQueue;
  if (!queue) return null;
  if (!queue.length) {
    await pollPositive(() => queue.length > 0, DIALOG_WAIT_TIMEOUT_MS);
  }
  return queue.length ? queue.shift() : null;
}

// Shared by the dialog_accept/dialog_dismiss handlers below AND run/step/prepare.js's pre-arm (EXEC-29) —
// both ultimately answer a live Playwright Dialog the same way from the same recorded step
// shape, just at different moments relative to the triggering click. Safe to call twice on the
// same dialog (a pre-armed answer racing the marker step's own drain): Playwright throws on the
// second accept()/dismiss() call, caught and ignored here exactly as it always was.
function _recordedDialog(step) {
  try {
    const parsed = JSON.parse((step && step.value) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_e) { return {}; } // non-JSON value: nothing recorded
}

// "alert" | "confirm" | "prompt" | "" — the kind of dialog this dialog_accept/dialog_dismiss step answers.
function recordedDialogType(step) {
  const t = _recordedDialog(step).type;
  return typeof t === "string" ? t : "";
}

// The text a recorded prompt answer types (inputs filled in).
function promptAnswer(step, inputs) {
  const v = _recordedDialog(step).value;
  return interpolate(typeof v === "string" ? v : "", inputs);
}

async function answerDialog(dialog, step, inputs) {
  if (!dialog) return;
  if (step && step.type === "dialog_dismiss") {
    try { await dialog.dismiss(); } catch (_e) { /* dialog already resolved/gone */ }
    return;
  }
  try {
    await dialog.accept(promptAnswer(step, inputs));
  } catch (_e) { /* dialog already resolved/gone */ }
}

// A prompt the page answered itself (run.js arms it in a host-owned browser, where no dialog ever arrives): nothing
// to wait for. Without this the step waited the whole dialog timeout (120 s) for an event Electron never sends.
async function _answeredInPage(page, ctx) {
  if (!page || (ctx && ctx.dialogQueue && ctx.dialogQueue.length)) return false;
  const frames = typeof page.frames === "function" ? page.frames() : [page];
  const seen = await Promise.all(frames.map((f) => evalOn(f, pageScripts.takePromptAnswered).catch(() => false)));
  return seen.some((v) => v === true);
}

HANDLERS["dialog_accept"] = async (page, step, inputs, ctx) => {
  if (await _answeredInPage(page, ctx)) return;
  const dialog = await _drainDialogQueue(ctx);
  await answerDialog(dialog, step, inputs);
};

HANDLERS["dialog_dismiss"] = async (page, step, inputs, ctx) => {
  if (await _answeredInPage(page, ctx)) return;
  const dialog = await _drainDialogQueue(ctx);
  await answerDialog(dialog, step, inputs);
};

module.exports = { answerDialog, recordedDialogType, promptAnswer };
