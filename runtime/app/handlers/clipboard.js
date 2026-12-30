"use strict";
// Step handlers: the browser clipboard, and putting the person's copy back.

const pageScripts = require("../page_scripts");
const { typedText } = require("../interpolate");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { HANDLERS } = require("./table");

Object.assign(HANDLERS, {
  // The browser's clipboard, for a site that needs a real paste. The browser clipboard IS the computer's
  // clipboard: what clipboard_write puts there stays until something replaces it, and clipboard_read can
  // see anything the person copied. So a read binds ONLY into this run's inputs (never an event, a
  // failure report or the run's outputs -- see run/step_info.js declaredOutputNames), and no error message here
  // ever contains clipboard text.
  clipboard_write: async (page, step, inputs, ctx) => {
    const text = typedText(String(step.value ?? ""), inputs);
    if (!text.trim()) throw clipboardError("there is no text to copy");
    await grantClipboard(page);
    // The first write of a run keeps what the person had copied, to put it back when the run ends (restoreClipboard).
    // A value that cannot be read is left alone: it is never overwritten with a guess.
    const keep = ctx && ctx.runKeep;
    if (keep && keep.clipboardKept === undefined) {
      const before = await evalOn(page, pageScripts.clipboardRead, undefined, CLIPBOARD_DEADLINE_MS).catch(() => null);
      keep.clipboardKept = typeof before === "string" ? before : null;
    }
    const wrote = await evalOn(page, pageScripts.clipboardWrite, text, CLIPBOARD_DEADLINE_MS).catch(clipboardBlocked);
    if (wrote === EVAL_TIMED_OUT) throw clipboardNoAnswer();
  },

  clipboard_read: async (page, step, inputs) => {
    const name = String(step.output_name || "");
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) throw clipboardError("no valid name was given to keep the text under");
    await grantClipboard(page);
    const text = await evalOn(page, pageScripts.clipboardRead, undefined, CLIPBOARD_DEADLINE_MS).catch(clipboardBlocked);
    if (text === EVAL_TIMED_OUT) throw clipboardNoAnswer();
    if (!text) throw clipboardError("the clipboard is empty");
    inputs[name] = text;
  },
});

/** Put back what the person had copied before the run's first clipboard_write. Best effort, bounded, never throws. */
async function restoreClipboard(keep, page) {
  if (!keep || typeof keep.clipboardKept !== "string") return;
  const kept = keep.clipboardKept;
  keep.clipboardKept = undefined;
  try {
    if (!page || (typeof page.isClosed === "function" && page.isClosed())) return;
    await evalOn(page, pageScripts.clipboardWrite, kept, CLIPBOARD_DEADLINE_MS);
  } catch (_) { /* the person's clipboard stays as the run left it */ }
}

function clipboardError(why) {
  return Object.assign(new Error(`Clipboard: ${why}.`), { badInput: true });
}

// A clipboard call can sit waiting when the page is not in front; the seam (page_eval.js) bounds it.
const CLIPBOARD_DEADLINE_MS = 5000;

function clipboardNoAnswer() {
  return clipboardError("the browser did not answer in time (the page may need to be the one in front)");
}

function clipboardBlocked() {
  throw clipboardError("the browser would not let the workflow use the clipboard on this page (it needs a secure https page that is in front)");
}

// Clipboard access is per site and Chromium-only: grant it for the page's own origin, just in time,
// rather than for every page of the context.
async function grantClipboard(page) {
  let origin = "";
  try { origin = new URL(page.url()).origin; } catch (_) { /* no usable address */ }
  if (!origin || origin === "null") throw clipboardError("it can only be used on a web page, not a blank page");
  try {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  } catch (_) {
    throw clipboardError("this browser would not allow clipboard access");
  }
}

module.exports = { clipboardError, restoreClipboard };
