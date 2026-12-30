"use strict";
// Pressing the right row of a suggestion list.

const pageScripts = require("../page_scripts");
const { interpolate } = require("../interpolate");
const { evalOn, countOn } = require("../page/page_eval");
const { ACTION_TIMEOUT_MS, SECONDARY_ACTION_TIMEOUT_MS } = require("../run_config");
const { asObject } = require("../step_utils");
const { withDeadline } = require("../proof/assertions");
const { resolveStep, rootCandidates } = require("../resolution");
const { PRIMARY, withLocator, runLocatorStep, stepWithSelector } = require("../page/locators");
const { clickWithWitness } = require("./click");

// The words a pick looks for: the named input's value, or the recorded typed words when the step names no input (typed as
// a fixed text, or the input was given up later; EZ-74).
function suggestionWords(step, inputs) {
  const hints = asObject(step.handler_hints);
  const raw = hints.suggestion_input ? inputs[hints.suggestion_input] : hints.suggestion_text;
  return String(raw == null ? "" : raw).trim();
}

function confirmedPick(step) {
  const eb = asObject(step.entity_binding);
  return eb.self_target === true && eb.confirmed === true && !!eb.container_selector && !!eb.identifier;
}

// Presses the row `find` gives once the list is still: it says it is not loading, has read the same for a moment (prices
// may tick), and the row can be pressed. After any wait the rows are counted again. Nothing was pressed when this fails.
// shortcut: a list that rests longer than this, shows no sign of loading and then grows is taken as it stands; wait on its
// request if that is seen.
const SUGGESTIONS_STILL_MS = 1000;
const SUGGESTIONS_WAIT_MS = 10000;
async function pressWhenStill(page, step, inputs, rows, find) {
  const deadline = Date.now() + SUGGESTIONS_WAIT_MS;
  // The rows' words, or null while the list is loading or cannot be read.
  const look = () => withDeadline(async () => {
    const roots = await rootCandidates(page, step, inputs);
    const lists = roots.map((root) => root.locator(`[role="listbox"], ${rows}`));
    if ((await Promise.all(lists.map((list) => list.evaluateAll(pageScripts.listLoading)))).some(Boolean)) return null;
    return JSON.stringify(await Promise.all(roots.map((root) => root.locator(rows).allInnerTexts()))).replace(/\d+/g, "#");
  }, deadline, null);
  const still = async () => {
    let seen = await look();
    let since = Date.now();
    while (seen === null || Date.now() - since < SUGGESTIONS_STILL_MS) {
      if (Date.now() >= deadline) throw new Error("The list of suggestions was still loading or changing, so nothing was picked.");
      await new Promise((r) => setTimeout(r, 100));
      const now = await look();
      if (now !== seen) { seen = now; since = Date.now(); }
    }
    return seen;
  };
  let row;
  try {
    for (;;) {
      const seen = await still();
      row = await find();
      const from = Date.now();
      // Waits for a cover to go, without pressing. A layer of the row's own over it is pressed through (clickWithWitness).
      await row.click({ trial: true, timeout: ACTION_TIMEOUT_MS }).catch(async (err) => {
        if ((await evalOn(row, pageScripts.coveredByOwnControl, undefined, 800).catch(() => false)) !== true) throw err;
      });
      row = await find(); // counted again: rows that differ only in their numbers read the same to look()
      if (Date.now() - from < SUGGESTIONS_STILL_MS && (await look()) === seen) break;
    }
  } catch (err) { throw Object.assign(err, { nothingDone: true }); }
  await clickWithWitness(row);
}

// The one suggestion on show that contains the typed value (any letter case). None or several fail the step.
async function pickSuggestion(page, step, inputs, name) {
  const answered = step._pick_answer != null;
  // Several fitted and the person named one: only the row that reads exactly so (resolution/rows.js::entityRoots).
  const s = !answered || confirmedPick(step) ? step : { ...step, entity_binding: { container_selector: '[role="option"]',
    identifier: String(step._pick_answer), match: "contains", self_target: true, confirmed: true } };
  try {
    await pressSuggestion(page, s, inputs, name);
  } catch (err) {
    if (!answered && !err.mayHaveActed && (err.entitySeveral || err.ambiguous)) await nameTiedRows(page, s, inputs, err);
    throw err;
  }
}

// The rows that fit, in their own words, for the question a watched run asks (run/ask_person.js::askWhichOption). Nothing is added
// when they cannot be told apart, or are too many to list: the run stops as it did.
const MAX_TIED_ROWS = 8;
async function nameTiedRows(page, step, inputs, err) {
  const eb = asObject(step.entity_binding);
  const sure = confirmedPick(step);
  const words = sure ? interpolate(String(eb.identifier), inputs).trim() : suggestionWords(step, inputs);
  const rows = sure ? eb.container_selector : '[role="option"]';
  const said = await withDeadline(async () => {
    const lists = await Promise.all((await rootCandidates(page, step, inputs)).map((root) => root.locator(rows).filter({ visible: true }).allInnerTexts()));
    return lists.flat().map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => t.toLowerCase().includes(words.replace(/\s+/g, " ").toLowerCase()));
  }, Date.now() + SECONDARY_ACTION_TIMEOUT_MS, []).catch(() => []);
  if (said.length < 2 || said.length > MAX_TIED_ROWS || new Set(said.map((t) => t.toLowerCase())).size < said.length) return;
  Object.assign(err, { tiedLabels: said, pickAsked: words, noMemory: true, pickText: `${said.length} rows in the list show "${words}". Which one should be picked?` });
}

async function pressSuggestion(page, step, inputs, name) {
  const value = suggestionWords(step, inputs);
  const hints = asObject(step.handler_hints);
  if (!value && (hints.suggestion_input || !confirmedPick(step))) throw Object.assign(new Error(`Input "${name}" is empty, so no suggestion can be picked.`), { badInput: true });
  // The person confirmed this row as the pick: the list is already looked in by that rule, and the row it finds is the
  // option itself, so searching for an option inside it found nothing (PG-51).
  if (confirmedPick(step)) {
    await withLocator(page, step, inputs, PRIMARY, 0, () => pressWhenStill(page, step, inputs, step.entity_binding.container_selector,
      () => resolveStep(page, step, inputs))); // looked for again: a second match may have come meanwhile
    return;
  }
  const options = `[role="option"]:has-text(${JSON.stringify(value)})`;
  // withLocator refuses a selector that matches several options; the list is counted again once it is still.
  await runLocatorStep(page, stepWithSelector(step, options), inputs, async (first, all) => {
    await first.waitFor({ state: "visible", timeout: ACTION_TIMEOUT_MS }).catch((err) => { throw Object.assign(err, { nothingDone: true }); });
    await pressWhenStill(page, step, inputs, '[role="option"]', async () => {
      const n = await countOn(all);
      if (n === 1) return first;
      throw n > 1 ? Object.assign(new Error("More than one suggestion shows the typed words, so nothing was picked: the list matched more than one element."), { ambiguous: true })
        : new Error("The suggestion went away before it could be picked.");
    });
  });
}

module.exports = { suggestionWords, pickSuggestion, confirmedPick };
