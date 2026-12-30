"use strict";
// Small pure reads of a step or a plan: upload names, file and tab follow-ups, run_if, outputs
// and pick notes.

const { resolveStepPage, shownAnswer, tabsNow } = require("../page/tabs");
const { interpolate } = require("../interpolate");
const { PAGE_LOAD_TIMEOUT_MS } = require("../run_config");
const proof = require("../proof/proof");
const effectProbes = require("../proof/effect_probes");
const { wantedIdentity } = require("../proof/result_probes");
const { asArray, asObject } = require("../step_utils");
const { openedInTab } = require("../handlers");
const { resolveUploadPaths } = require("../page/uploads");
const agentSpan = require("../runs/agent_span");

// The one file an upload step sends, by name, or null (not an upload, several files, or no readable path). Only the
// name is ever used, and only to look for it on a page.
function uploadFileName(step, inputs, steps = null) {
  // A press that sends the files an earlier step chose ("choose files, then press Upload") has no file of its own: its
  // fresh_look check names that pick (probe.file_from = the pick's step key), and the pick's file is looked for.
  if (step && step.type !== "upload" && Array.isArray(steps)) {
    const checks = asArray(asObject(asObject(step.validation).effect).checks);
    const look = checks.find((c) => c && c.probe && c.probe.type === "fresh_look" && c.probe.file_from);
    const pick = look && steps.find((s) => s && s.source_step_key === look.probe.file_from);
    if (pick) return uploadFileName(pick, inputs);
  }
  if (!step || step.type !== "upload") return null;
  try {
    const paths = resolveUploadPaths(interpolate(String(step.value ?? ""), inputs));
    return paths.length === 1 ? require("node:path").basename(paths[0]) : null;
  } catch (_) {
    return null;
  }
}

// The value a step's row_with_identity check wants to find on the page more often than before, or null. Counted on the
// page before the action (the notebook's `nameCountBefore`), so only the same needle can be looked for afterwards.
function identityNeedle(step, inputs) {
  const effect = step && step.validation && step.validation.effect;
  const check = effect && Array.isArray(effect.checks) && effect.checks.find((c) => c && c.probe
    && c.probe.type === "row_with_identity" && !(c.calibrated === false && effectProbes.hasBasis(c)));
  return check ? wantedIdentity(check.probe, inputs) : null;
}

// The step's later-step check, unless a proven test run showed it dead: `step` (a later step uses the file this one
// makes) or `row_step` (a later step acts on the row this one made; counts only when the row was new).
function laterCheckOf(effect) {
  return asArray(effect && effect.checks).find((c) => c && c.id && c.probe && c.probe.type === "later_step"
    && (c.probe.step || c.probe.row_step) && !(c.calibrated === false && effectProbes.hasBasis(c))) || null;
}

// The step that saves the file step `i` made (PG-14): the recording saw the file come straight from it, with nothing but
// the new tab noted in between. A file that is really saved is the result itself. Null when it would prove nothing: a
// file or a tab was already waiting before the step acted, or the step cannot be undone. After several files only the
// last one counts, so two presses are never both proven by the first press's file. Top level only.
// shortcut: a file an EARLIER action started, arriving only after this click, still proves this click even if it did
// nothing; tie each file to the click that asked for it if that is ever met.
const FILE_SAVED = "file_saved";

function fileStepAfter(ctx, state, steps, i) {
  if (!proof.safeToRepeat(steps[i]) || steps[i].consequence_unknown === true || state.loopDepth > 0 || state.forkDepth > 0 || !Array.isArray(ctx.downloadQueue) || ctx.downloadQueue.length) return null;
  let n = i + 1;
  while (steps[n] && (steps[n].type === "tab_open" || steps[n].type === "popup")) n++;
  let last = null;
  for (; steps[n] && steps[n].type === "download_observed"; n++) last = steps[n];
  if (!last || !last.source_step_key) return null;
  const known = new Set(ctx.tabs.pages.values());
  const waiting = [...tabsNow(ctx.tabs).keys()].some((p) => !known.has(p));
  return openedInTab(last) && (waiting || ctx.tabs.pages.has(asObject(last.tab).id)) ? null : last;
}

// The tab step `i` opens, for reading its checks on (PG-01): the step after it is the recorded tab, opened by the site
// from this step's own tab. Null (the clicked page is read) when the step opens none or the tab did not come.
// `before` (tabsNow, taken before the step acted): a tab that was already there and shows the same thing proves nothing.
function openedTabOf(ctx, steps, i, before = null) {
  const next = asObject(steps[i + 1]);
  const tab = asObject(next.tab);
  const own = String(asObject(asObject(steps[i]).tab).id || "tab_0");
  if (next.type !== "tab_open" || tab.opened_by !== "site" || String(tab.opener_tab || "tab_0") !== own) return null;
  return async () => {
    const page = await resolveStepPage(ctx.tabs, next, { watch: ctx.watch, loadTimeoutMs: PAGE_LOAD_TIMEOUT_MS }).catch(() => null);
    return page && before && before.has(page) && before.get(page) === shownAnswer(page) ? null : page;
  };
}

// Near-match picks (choice.js) are not allowed once a step that cannot be undone lies ahead.
// `state.irreversibleAfter` holds, for each step being run from the outside in, whether a step that cannot be undone
// follows it at its own level; every entry but the last is a loop, option or called workflow this step sits inside.
function markPick(steps, i, state) {
  if (!steps[i]) return;
  const outer = state && Array.isArray(state.irreversibleAfter) ? state.irreversibleAfter.slice(0, -1) : [];
  steps[i]._strict_pick = steps.slice(i).some((s) => s && s.destructive === true) || outer.some(Boolean);
}

// A near pick is said out loud in the run's result.
function takePickNote(state, step, i) {
  if (step._pick_note && !state.warnings.includes(step._pick_note)) state.warnings.push(step._pick_note);
  delete step._pick_note;
  // Said once, however many steps use the same renamed element (T-UX-55).
  const note = step._element_note;
  if (note && !state.warnings.some((w) => w.endsWith(note))) state.warnings.push(`Step ${i + 1}: ${note}`);
  delete step._element_note;
}

const stepKeyOf = (step, i) => String(step.source_step_key || i);

// ── run_if and outputs ───────────────────────────────────────────────────────────────────────

// { input, op: "not_empty" | "equals" | "not_equals", value? }. Anything malformed means "run the
// step": a bad condition must never silently remove a step from a run.
function runIfDecision(step, inputs) {
  const cond = step && step.run_if;
  if (!cond || typeof cond !== "object" || !cond.input) return null;
  const raw = inputs ? inputs[cond.input] : undefined;
  const have = raw !== undefined && raw !== null && String(raw).trim() !== "";
  const op = String(cond.op || "not_empty");
  let run;
  if (op === "not_empty") run = have;
  else if (op === "equals") run = have && String(raw).trim() === String(cond.value ?? "").trim();
  else if (op === "not_equals") run = !have || String(raw).trim() !== String(cond.value ?? "").trim();
  else return null;
  return { skip: !run, input: String(cond.input) };
}

// A {{placeholder}} cannot reach inside an object, so each plain field of an agent_span answer is also bound on
// its own as `<output_name>_<field>` (see agent_span.js). That is what lets a later step use the answer, and what
// `run_if` reads to choose between steps.
const flattenAnswer = agentSpan.flattenAnswer;

// Every extract / agent_span answer output_name, nested bodies included. `withPrivate` also lists a
// clipboard_read's name: it must survive a pause (server/execute/end.js carries it across) but is never reported
// to the caller, because the clipboard may hold anything the person copied.
function declaredOutputNames(steps, withPrivate = false) {
  const names = [];
  const walk = (list) => {
    for (const s of Array.isArray(list) ? list : []) {
      if (!s || typeof s !== "object") continue;
      if (s.type === "extract" && s.output_name) names.push(String(s.output_name));
      if (s.type === "agent_span" && s.answer && s.answer.output_name) names.push(String(s.answer.output_name));
      if (withPrivate && s.type === "clipboard_read" && s.output_name) names.push(String(s.output_name));
      walk(s.steps);
      if (s.for_each) walk(s.for_each.steps);
      if (s.branch) walk(s.branch.steps);
    }
  };
  walk(steps);
  return names;
}

// The values this run read off the page, by name: every extract step's output_name (nested bodies
// included) that now holds a value. A name no step produced is simply absent.
function collectOutputs(steps, inputs) {
  const names = declaredOutputNames(steps);
  const out = {};
  for (const n of names) if (inputs && inputs[n] !== undefined) out[n] = inputs[n];
  return out;
}

module.exports = {
  uploadFileName,
  identityNeedle,
  openedTabOf,
  fileStepAfter,
  FILE_SAVED,
  laterCheckOf,
  stepKeyOf,
  runIfDecision,
  declaredOutputNames,
  collectOutputs,
  flattenAnswer,
  markPick,
  takePickNote,
};
