"use strict";
// errors.js — the one place raw internal/Playwright error text is turned into something a
// person (or the recovery agent) can read. Every failure funnel (run/failures.js's stepFailure,
// server/'s catch-alls, http_client.js) routes
// through here instead of hand-rolling its own wording, so the mapping only needs to live once.
//
// plainCause() never throws and never loses information: `detail` always carries at least the
// first line of the original message, so recovery (which reads err.message today) keeps working
// even for patterns this file doesn't recognize yet.

// Ordered: first pattern to match wins. Keep specific traps (e.g. "intercepts pointer events")
// before generic ones (e.g. "Timeout").
const PATTERNS = [
  [/intercepts pointer events/i, "Another element was covering the target, so the click couldn't land."],
  [/strict mode violation/i, "The recorded selector matched more than one element on the page."],
  [/Target (page|closed)|has been closed/i, "The browser tab closed before the step finished."],
  [/Timeout \d+ms exceeded/i, "The page didn't respond in time — the element never appeared or the action never completed."],
  [/net::ERR_/i, "The page failed to load (network error)."],
  [/Executable doesn't exist/i, "The browser couldn't start — its files are missing or damaged."],
  [/Invalid regular expression/i, "One of the skill's patterns isn't valid — it needs to be fixed at compile time."],
  [/is not a valid selector/i, "One of the skill's selectors isn't valid — it needs to be fixed at compile time."],
  [/Verification failed: value_equals/i, "The box did not keep what was typed. It may take fewer characters, or the page changed it."],
  [/Verification failed/i, "The step ran, but the page did not show what it should afterwards."],
  [/Element is disabled/i, "The button stayed greyed out, so it could not be pressed."],
];

// Playwright appends a multi-line "Call log:" trace to many errors — useful in server logs,
// noise in a message shown to a person. Keep only the first line for `detail`.
function firstLine(message) {
  const text = String(message == null ? "" : message);
  const idx = text.indexOf("\nCall log:");
  const head = idx === -1 ? text : text.slice(0, idx);
  return head.split("\n")[0].trim();
}

// The runtime's own stops are marked with a flag, not with Playwright text.
const BY_FLAG = [
  ["notANumber", "The value found on the page was not a number, as it was when recorded, so it was not read."],
  ["resolveMiss", "The button or box this step uses is not on the page. The website may have changed."],
  ["ambiguous", "More than one thing on the page looks like what this step uses, so nothing was clicked."],
  ["tabNotFound", "The tab or window this step works in was not open. A pop-up may have been blocked or closed."],
  ["entityNotFound", "The row this step works on is not on the page."],
  ["frameNotFound", "The part of the page this step works in did not load."],
];

// { summary: one plain sentence, detail: first line of the raw message (still technical,
// meant for the recovery agent / logs, never hidden from evidence). Never throws.
function plainCause(err) {
  const raw = (err && err.message) || String(err || "");
  const detail = firstLine(raw) || "No error message was provided.";
  // A deliberate stop (a popup with no recorded answer, an app fault, a bad input, "couldn't confirm") is thrown
  // with a sentence written for a person. It is the summary; wrapping it as "unexpected" would hide the cause.
  if (err && (err.forkDecisionNeeded || err.fault || err.badInput || err.optionMissing || err.elementDoubt || err.agentSpanRefused || err.handoverFailed)) return { summary: detail, detail: "" };
  // The step hung on the page's own OK/Cancel box that no one here may answer (cascade.js marks it); run/plan.js presses
  // Cancel before the run ends. Said as such, not as "the page didn't respond" (BUILD-117 (4)).
  if (err && err.dialogPending && (err.dialogPendingType === "confirm" || err.dialogPendingType === "prompt")) {
    const words = String(err.dialogPendingMessage || "").trim().slice(0, 200);
    return { summary: `The page asked${words ? ` "${words}"` : " a question"} in its own OK/Cancel box. Nobody could answer it during this run, so Cancel was pressed and the run stopped.`, detail };
  }
  // A popup only a person may answer was in the way (cascade.js): say which, a step that cannot be undone included.
  if (err && err.decisionDialog) {
    const { title, buttons = [] } = err.decisionDialog;
    return { summary: `A popup${title ? ` ("${title}")` : ""} is open and needs an answer from a person${buttons.length ? ` (${buttons.map((b) => `"${b}"`).join(", ")})` : ""}. `
      + `${err.actionMayHaveTakenEffect ? "Something was already clicked or typed, so check the app before running this again." : "It was left as it is, and this step was not done."}`, detail };
  }
  for (const [flag, summary] of BY_FLAG) {
    if (!err || !err[flag]) continue;
    // "Nothing was clicked" is about the last look only: an earlier press on this step may have gone through.
    return { summary: err.actionMayHaveTakenEffect ? summary.replace(", so nothing was clicked.", ". Something was already clicked or typed, so check the app before running this again.") : summary, detail };
  }
  for (const [re, summary] of PATTERNS) {
    if (re.test(raw)) return { summary, detail };
  }
  return { summary: "Something unexpected went wrong.", detail };
}

module.exports = { plainCause, firstLine };
