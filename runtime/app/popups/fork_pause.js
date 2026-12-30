"use strict";
// fork_pause.js — the pause/resume contract for an outcome fork that needs a PERSON to decide
// (an unreviewed consequential option like Replace, a policy of "ask me", or a popup nobody
// recorded). A sibling of agent_span.js and handover.js: a planned pause, not a
// failure, so it never touches recovery_stage.js's escalation state or retry_budget.js's map.
//
// What differs from an agent span's answer, and why:
// - The question is for a human. The response says so in plain words and carries
//   `_meta["conxa/fork"].requires_human = true`, so the Build Studio sandbox routes it to a
//   person (never to its LLM answerer) and an MCP agent is told to ask the user rather than
//   decide for them.
// - The answer is a choice id from a fixed list built from what was actually offered (a state's
//   own options, or the buttons visible on an unrecognised popup) plus "stop". Anything else is
//   an invalid answer and gets a bounded re-ask.
// - No page-drift check on resume, though a host panel keeps its input shield on during a fork pause (the person answers
//   in chat, not in the page). A plain Chrome window has no shield, so the person may still have clicked in it;
//   run/fork_step.js::runForkAnswer looks at the page again and copes with that.

const { STOP_CHOICE } = require("./fork");
const { capture } = require("../page/page_geometry");

// Bounded re-ask for an unusable popup answer. Its own small piece of state, apart from recovery's budget.
const REVIEW_RETRY_MAX = 2;
const _reviewRetries = new Map(); // `${slug}:${stepIndex}` -> attempts

function checkReviewRetry(slug, stepIndex) {
  const key = `${slug}:${stepIndex}`;
  const attempts = (_reviewRetries.get(key) || 0) + 1;
  _reviewRetries.set(key, attempts);
  return attempts <= REVIEW_RETRY_MAX;
}

function clearReviewRetry(slug, stepIndex) {
  _reviewRetries.delete(`${slug}:${stepIndex}`);
}

// Accept either {choice: "<id>"} or the bare id string -- an MCP agent will do both.
// `fields` are the popup's offered text boxes: `fills` may only hold text for those.
function validateForkAnswer(answer, validIds, fields = [], personOnly = false) {
  const raw = (answer && typeof answer === "object") ? answer.choice : answer;
  if (typeof raw !== "string" || !raw.trim()) {
    return { valid: false, choice: null, errors: ['answer must be {"choice": "<one of the listed choices>"}'] };
  }
  const choice = raw.trim();
  if (!validIds.includes(choice)) {
    return { valid: false, choice: null, errors: [`"${choice}" is not one of the listed choices: ${validIds.join(", ")}`] };
  }
  if (personOnly && choice !== "__stop__" && (!answer || answer.by !== "person")) {
    return { valid: false, choice: null, errors: ['only the user may answer this popup: ask them, then send "by": "person" with their choice'] };
  }
  const fills = {};
  for (const f of fields || []) {
    const typed = answer && answer.fills && answer.fills[f.label];
    if (typeof typed === "string" && typed) fills[f.label] = typed.slice(0, 500);
  }
  return { valid: true, choice, errors: [], fills: Object.keys(fills).length ? fills : null };
}

function describeRole(role) {
  if (role === "consequential") return " (changes or removes data)";
  if (role === "stop") return "";
  return "";
}

// MCP response for a planned fork pause. `info` is run/fork_step.js's forkPause payload
// ({title, text, reason, suggested, unknown, choices}).
async function buildForkRequest(page, stepIndex, info, opts = {}) {
  const url = (() => { try { return page.url(); } catch (_) { return ""; } })();
  const choices = Array.isArray(info.choices) ? info.choices : [];
  const validIds = choices.map((c) => c.id);
  const suggestedNote = info.knownFromMap ? "  [what other workflows on this app chose]" : "  [what was chosen when this was recorded]";
  const lines = choices.map((c) => `  - ${c.id}: ${c.label}${describeRole(c.role)}${c.id === info.suggested ? suggestedNote : ""}`);

  const why = info.unknown && info.knownFromMap
    ? info.reason === "consequential_unapproved"
      ? "this popup is known from other workflows on this app, but its choice that changes or removes data has not been approved to run automatically"
      : "this popup is known from other workflows on this app, but no one has said what to do about it here"
    : info.unknown
    ? "an unexpected popup appeared that this workflow was never taught about"
    : info.reason === "consequential_unapproved"
      ? "the popup offers a choice that can change or remove data, and nobody has approved doing that automatically"
      : "this workflow is set to ask a person each time";

  const retryNote = opts.validationErrors && opts.validationErrors.length
    ? `\n\nThe previous answer was not usable:\n${opts.validationErrors.map((e) => `- ${e}`).join("\n")}`
    : "";

  if (info.agent) return buildAgentRequest(page, stepIndex, info, opts, { url, choices, lines });

  const header =
    `Execution paused at step ${stepIndex + 1}: ${info.element ? "the element this step uses has changed on the page"
      : info.pickNear ? "the list has no exact match for what was asked"
      : info.skipStep ? "what this step clicks is not on the page"
      : info.pickTie ? "more than one option fits what was asked" : "a popup needs a decision from the person running this"}.\n` +
    `Page URL: ${url}\n` +
    (info.pickTie || info.skipStep
      ? `${info.text}\n\n`
      : `Popup: ${info.title || "(untitled)"}${info.text ? `\n${info.text}` : ""}\n\n` +
        `Why it stopped: ${why}.\n\n`) +
    `ASK THE USER which option to take. Do not choose for them -- this is their data. Choices:\n` +
    `${lines.join("\n")}\n\n` +
    `Then resume by calling execute_skill again with:\n` +
    `  resume_from: ${stepIndex}\n` +
    `  review_results: { "${stepIndex}": { "choice": "<id from the list above>" } }${retryNote}`;

  const content = [{ type: "text", text: header }];
  const shot = await capture(page, { type: "jpeg", quality: 80 });
  if (shot) {
    content.push(
      { type: "text", text: "Current page:" },
      { type: "image", data: shot.toString("base64"), mimeType: "image/jpeg" }
    );
  }

  return {
    content,
    _meta: {
      "conxa/fork": {
        step_index: stepIndex,
        title: info.title || "",
        message: info.text || "",
        reason: info.reason || "",
        unknown: !!info.unknown,
        suggested: info.suggested || null,
        choices: choices.map((c) => ({ id: c.id, label: c.label, role: c.role })),
        requires_human: true,
        // Which step is being skipped, so the app can send a yes to the admin.
        ...(info.skipStep ? { skip_step: info.skipStep } : {}),
      },
    },
  };
}

// EXEC-49 P5: the popup was never taught to this workflow and the run has a caller that can reason (an
// MCP client). It decides, from what the USER is trying to get done, and asks the user when unsure.
// Only the popup's own visible buttons are offered, and none that looks irreversible (those never get
// here: the run stops instead).
async function buildAgentRequest(page, stepIndex, info, opts, { url, choices, lines }) {
  const retryNote = opts.validationErrors && opts.validationErrors.length
    ? `\n\nThe previous answer was not usable:\n${opts.validationErrors.map((e) => `- ${e}`).join("\n")}`
    : "";
  const goal = [opts.workflow, opts.goal].filter(Boolean).join(" -- ");
  const actedNote = info.acted
    ? "\nThe step's own action already ran; this popup appeared as a result. After you answer, the step's result is re-checked, not repeated.\n"
    : "";
  // BUILD-106 (1): the page's own OK/Cancel box. Its words are passed on exactly as the page wrote them, for you to read;
  // Conxa does not read meaning into them. It stays open until you answer; with no answer in time Cancel is pressed.
  const popup = info.native
    ? `Popup: the page's own OK/Cancel box. Its words, as the page wrote them:\n${info.text || "(no words)"}\n` +
      `It stays open until you answer. If no answer comes in time, Cancel is pressed and the run ends as "couldn't confirm".\n`
    : `Popup: ${info.title || "(untitled)"}${info.text ? `\n${info.text}` : ""}\n`;
  const header =
    `Execution paused at step ${stepIndex + 1}: a popup this workflow was never taught about appeared and needs an answer.\n` +
    `Page URL: ${url}\n` +
    (goal ? `Workflow: ${goal}\n` : "") +
    (info.stepIntent ? `Step: ${info.stepIntent}\n` : "") +
    `${popup}${actedNote}\n` +
    (info.personOnly
      ? `Only the user may answer it: ask them in the chat which button to press, and answer with "by": "person". `
      : `Decide using what the user is trying to get done. If you are not sure which button is right, ` +
        `ASK THE USER in the chat before answering -- it is their data. `) +
    `Pick only a button from this list:\n` +
    `${lines.join("\n")}\n\n` +
    ((info.fields || []).length
      ? `It has these text boxes: ${info.fields.map((f) => `"${f.label}"`).join(", ")}. To type in them add "fills": { "<box>": "<text>" } to your answer.\n\n`
      : "") +
    `Then resume by calling execute_skill again with:\n` +
    `  resume_from: ${stepIndex}\n` +
    `  review_results: { "${stepIndex}": { "choice": "<id from the list above>" } }${retryNote}`;

  const content = [{ type: "text", text: header }];
  // No picture while the page's own box is open: the page is frozen behind it, so a screenshot could only wait.
  const shot = info.native ? null : await capture(page, { type: "jpeg", quality: 80 });
  if (shot) {
    content.push(
      { type: "text", text: "Current page:" },
      { type: "image", data: shot.toString("base64"), mimeType: "image/jpeg" }
    );
  }
  return {
    content,
    _meta: {
      "conxa/fork": {
        step_index: stepIndex,
        title: info.title || "",
        message: info.text || "",
        reason: info.reason || "",
        ...(info.native ? { native: true } : {}),
        unknown: true,
        suggested: null,
        choices: choices.map((c) => ({ id: c.id, label: c.label, role: c.role })),
        ...((info.fields || []).length ? { fields: info.fields.map((f) => ({ label: f.label, kind: f.kind })) } : {}),
        // What a "keep this answer" needs: which popup it was.
        ...(info.signature ? { signature: info.signature, step_key: info.stepKey } : {}),
        requires_human: !!info.personOnly,
        agent: true,
      },
    },
  };
}

module.exports = { validateForkAnswer, buildForkRequest, STOP_CHOICE, checkReviewRetry, clearReviewRetry, REVIEW_RETRY_MAX };
