"use strict";
// Finding and pressing an option in a list, menu or dropdown.

const pageScripts = require("../page_scripts");
const { interpolate } = require("../interpolate");
const { evalOn, countOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { ACTION_TIMEOUT_MS, SECONDARY_ACTION_TIMEOUT_MS } = require("../run_config");
const { asObject, asArray } = require("../step_utils");
const { pollPositive } = require("../proof/assertions");
const { pinOnly } = require("../resolution");
const { ACT_AT_SCORE, isCutLabel, normLabel, matchOption, droppedSymbols, tiedLabels, nearPickNote, optionsSummary } = require("../popups/choice");
const { clickWithWitness } = require("./click");

// Multiple-choice control kind (radio/select/aria_radio/aria_listbox/checkbox-group) — see
// CLAUDE.md's multiple-choice plan and compiler/choice.py, which produces this shape.
// handler_hints.choice is absent on every step compiled before this feature existed, so every
// choice branch below is additive: an old compiled skill falls straight through to its original,
// unchanged behavior.
function _choiceHints(step) {
  const hints = asObject(step.handler_hints);
  return hints.control_kind === "choice" ? asObject(hints.choice) : null;
}

// How long to wait for a popup listbox to render its options after clicking its opener. Short:
// this is a local UI toggle, not a network round-trip, and a miss falls through to the ordinary
// locator wait below rather than failing here.
const CHOICE_MENU_OPEN_TIMEOUT_MS = 2000;

/** Click a popup listbox's opener when its options are not already on the page.
 *
 * Deterministic and zero-LLM (Tier 1): the opener is a compile-time recorded selector, not a
 * guess. A no-op when the menu is already open, when the recording captured no opener (an
 * always-visible group, or a skill compiled before openers were recorded), or when the opener
 * cannot be clicked — in every one of those cases the caller's own locator wait is still the
 * thing that decides success or failure, so this never converts a real miss into a false pass.
 */
async function _ensureChoiceMenuOpen(page, choice, option) {
  const opener = String((choice && choice.opener_selector) || "").trim();
  // A choice the recording never saw has no address of its own: the list itself is looked for.
  const shown = option && (option.selector || (option.added && "role=listbox"));
  if (!opener || !shown) return;
  try {
    const n = await countOn(page.locator(shown));
    if (n !== EVAL_TIMED_OUT && n > 0) return; // already open
    await page.locator(opener).first().click({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
    await page.locator(shown).first()
      .waitFor({ state: "attached", timeout: CHOICE_MENU_OPEN_TIMEOUT_MS });
  } catch (_) {
    // Leave the outcome to the caller's locator step.
  }
}

// An open popup list found by what it is, not by the recorded option's own address: pages like GitHub and Salesforce
// generate option ids anew, so a stored id lands on whichever option got that number this time (BUG-008, BUG-024).
async function _openListbox(page, choice) {
  const name = String((choice && choice.group_label) || "").trim();
  try {
    const named = name ? `role=listbox[name=${JSON.stringify(name)}]` : "";
    if (named && (await countOn(page.locator(named))) === 1) return named;
    // Not told apart by name: every open list is searched, and the words must still match exactly one option.
    return (await countOn(page.locator("role=listbox"))) > 0 ? "role=listbox" : "";
  } catch (_) { return ""; }
}

// The one live option whose words (all of them, or its first line) are the recorded label; -1 for none or several.
// Never a prefix: "bug" must not pick "bug report". Only a label cut at the old recording limit may be a start (EZ-36).
function liveOptionIndex(label, texts) {
  const hits = liveOptionHits(label, texts);
  return hits.length === 1 ? hits[0] : -1;
}

function liveOptionHits(label, texts) {
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase();
  const want = norm(label);
  const cut = isCutLabel(label);
  for (const read of [norm, (t) => norm(String(t || "").trim().split("\n")[0])]) {
    const hits = asArray(texts).map((t, i) => (read(t) === want || (cut && read(t).startsWith(want)) ? i : -1)).filter((i) => i >= 0);
    if (hits.length) return want ? hits : [];
  }
  return [];
}

const notSet = (label, want, why) => `"${label}" could not be set to "${want}": ${why}, so the run stopped before the form was sent.`;

// Single-option choice (radio/select/aria_radio/aria_listbox): resolve the caller's value against
// the recorded option set, or fail closed naming every valid option — never fall back to
// whichever option happened to be recorded, which would silently submit a wrong answer.
// `recorded`: the recorded words to look for in the list the page shows now, when `choice` holds that list.
function _resolveChoiceOption(step, inputs, choice, recorded = "") {
  // A person's answer is that choice or nothing.
  const strict = step._strict_pick === true || step._pick_answer != null;
  const asked = interpolate(step.value || "", inputs);
  const wanted = recorded || asked;
  // What was asked, if the list offers it exactly, beats an answer saved on an earlier run.
  const exactAsked = matchOption(wanted, choice.options, { strict: true });
  // A label the person chose last time this pick fitted several options, if it is still offered; else what was asked.
  const remembered = !exactAsked && step._pick_answer == null && step._saved_pick
    && (choice.options || []).some((o) => o && o.label === step._saved_pick) ? step._saved_pick : null;
  const userValue = step._pick_answer != null ? step._pick_answer : (remembered || wanted);
  const option = matchOption(userValue, choice.options, { strict, minScore: ACT_AT_SCORE });
  step._pick_note = remembered
    ? `You asked for "${String(asked).trim()}". I picked "${remembered}", as you chose.`
    : nearPickNote(userValue, option);
  if (!option) {
    // badInput (see run/step/refusals.js's primaryErr.badInput check, and locators.js's identical existing
    // upload-handler pattern): no amount of re-resolving the element fixes a value that doesn't
    // match any recorded option -- fail straight through instead of burning Tier 3+ LLM recovery
    // on a mistake this message already explains.
    // Not acted on, but named: a near match below ACT_AT_SCORE, or a tie. Whether to ask is run/step/recover.js's decision.
    const near = matchOption(userValue, choice.options);
    const nearLabel = near && String(near.label || "").trim();
    const labels = nearLabel ? [nearLabel] : tiedLabels(userValue, choice.options);
    throw Object.assign(
      new Error(nearLabel
        ? `"${userValue}" is not in the list. The closest is "${nearLabel}".`
        : labels
          ? `"${userValue}" fits more than one option: ${labels.join(", ")}`
          : `"${userValue}" is not one of: ${optionsSummary(choice.options)}`),
      { badInput: true, ...(labels ? { tiedLabels: labels, pickAsked: String(recorded ? asked : userValue), pickNear: !!nearLabel } : {}) },
    );
  }
  // The read-back after a near, answered or remembered pick checks the option that was picked, not the words asked (LFB-036).
  step._picked_label = String(option.label || option.value || "");
  return { option };
}

// The option to look for in a dropdown. A person may have chosen one the site added after the recording (MD-48): it is
// not among the recorded options, and only the page's own list can say whether it is there.
function _dropdownOption(step, inputs, choice) {
  const isNew = (label) => !!label && !asArray(choice.options).some((o) => o && o.label === label);
  const added = (label, note) => {
    step._picked_label = label;
    step._pick_note = note;
    return { label, added: true };
  };
  if (step._pick_answer != null && isNew(step._pick_answer)) return added(step._pick_answer, null);
  try {
    return _resolveChoiceOption(step, inputs, choice).option;
  } catch (err) {
    if (step._pick_answer != null || !isNew(step._saved_pick)) throw err;
    return added(step._saved_pick, `You asked for "${interpolate(step.value || "", inputs).trim()}". I picked "${step._saved_pick}", as you chose.`);
  }
}

// Nothing was pressed, so the pick may be tried again and never counts as "may have acted".
const SHOWN_CHOICES_NAMED = 10;
function _optionMissing(label, shown, more) {
  const rest = shown.length - SHOWN_CHOICES_NAMED;
  const names = shown.slice(0, SHOWN_CHOICES_NAMED).map((s) => (s.length > 80 ? `${s.slice(0, 80)}...` : s)).join(", ");
  const near = more && more.pickNear ? ` The closest is "${more.tiedLabels[0]}".` : "";
  return Object.assign(new Error(`The list does not show exactly one choice called "${label}".${near}${names ? ` It shows: ${names}${rest > 0 ? ` and ${rest} more` : ""}.` : ""}`),
    { optionMissing: true, nothingDone: true, ...more });
}

// The recorded words are not in the list the page shows now (MD-48: a renamed choice). The same rules as for the recorded
// options decide on the live ones: a saved answer or a sure match is taken; else the error names the near ones, and
// run/step/recover.js decides whether to ask. A step that cannot be undone takes nothing but the recorded words.
// Only the person takes a choice that is another recorded one, or one whose symbols differ ("Rh +", "Rh -"): the recorded
// choice going away does not make its neighbour a new name for it. (Another word order is matchOption's rule.)
function _liveLabel(step, inputs, choice, option, texts) {
  const shown = asArray(texts).map((t) => String(t || "").replace(/\s+/g, " ").trim()).filter(Boolean);
  if (step.destructive === true || liveOptionHits(option.label, texts).length > 1) throw _optionMissing(option.label, shown);
  const recorded = option.added ? "" : option.label;
  try {
    const { label } = _resolveChoiceOption(step, inputs, { options: shown.map((words) => ({ label: words, value: words })) }, recorded).option;
    const wanted = step._pick_answer != null ? step._pick_answer : recorded || interpolate(step.value || "", inputs);
    const another = asArray(choice.options).some((o) => o && o.label !== option.label && normLabel(o.label) === normLabel(label));
    if (label !== step._pick_answer && label !== step._saved_pick && (another || droppedSymbols(wanted) !== droppedSymbols(label))) {
      step._pick_note = null;
      step._picked_label = option.label;
      throw Object.assign(new Error("not sure"), { tiedLabels: [label], pickAsked: interpolate(step.value || "", inputs), pickNear: true });
    }
    return label;
  } catch (err) {
    throw _optionMissing(option.label, shown, err.tiedLabels ? { tiedLabels: err.tiedLabels, pickAsked: err.pickAsked, pickNear: err.pickNear } : {});
  }
}

// Minimal CSS attribute-value escape for the native-radio fallback selector below — only needs
// to survive being placed inside a double-quoted [attr="..."] selector.
function _cssAttrEscape(value) {
  return String(value == null ? "" : value).replace(/[\\"]/g, "\\$&");
}

// The one row of an open list with these words. Right after typing, a list still shows the old suggestions for a moment
// (MD-42), so it is waited for. The row itself is held, so a list redrawn meanwhile cannot put another row in its place.
// Null when it never shows.
async function waitForOption(boxes, label) {
  const options = boxes.getByRole("option");
  let row = null;
  await pollPositive(async () => {
    const at = liveOptionIndex(label, await options.allInnerTexts());
    const held = at < 0 ? null : await pinOnly(boxes, options.nth(at));
    if (held && liveOptionIndex(label, await held.allInnerTexts()) === 0) row = held;
    return !!row;
  }, ACTION_TIMEOUT_MS);
  return row;
}

async function pickFromList(step, inputs, choice, boxes, option) {
  const texts = () => boxes.getByRole("option").allInnerTexts();
  let label = option.label;
  let row = await waitForOption(boxes, label);
  if (!row) {
    label = _liveLabel(step, inputs, choice, option, await texts());
    row = await waitForOption(boxes, label);
    if (!row) throw _optionMissing(label, await texts());
  }
  await pressOption(row, label);
}

// Presses a row of a list, once, and looks whether the page took it. Its errors are final: a second press could take a
// choice back. A row that is gone, or anything else that changed, is a pick; an unreadable page is no verdict.
// shortcut: a list that closes only because its box lost the cursor counts as a pick; the box often reads the same after a
// real pick, so it cannot tell. Upgrade when the recording keeps what a pick changed.
const PICK_TAKEN_MS = 10000;
async function pressOption(locator, label) {
  const row = locator.first();
  const look = async () => {
    const seen = await evalOn(row, pageScripts.pickSignature, undefined, 800);
    return seen && seen !== EVAL_TIMED_OUT ? seen : null;
  };
  await row.hover({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {}); // a highlight under the pointer is no answer
  const first = await look().catch(() => null);
  const before = first && first.own !== "chosen" ? first : null;
  let missed = null;
  try { await clickWithWitness(row); } catch (err) {
    if (!err.clickNotReceived || !err.mayHaveActed) throw err;
    missed = err; // some lists pick on mouse-down and close or fade, so the rest of the click lands behind them
  }
  if (!missed && !before) return;
  const taken = await pollPositive(async () => {
    if ((await countOn(row)) !== 1 || !(await row.isVisible())) return true;
    if (!before) return false;
    const now = await look();
    // After a press that went elsewhere, new words alone may be what took it (a cover saying "Loading").
    if (!now) return !missed;
    return now.own !== before.own || (!missed && now.words !== before.words);
  }, PICK_TAKEN_MS);
  if (!taken) {
    throw Object.assign(missed || new Error(`"${label}" was pressed in the list, but the page did not take it.`),
      { badInput: true, rowPressed: true, actionMayHaveTakenEffect: true });
  }
}

module.exports = {
  _choiceHints,
  notSet,
  _dropdownOption,
  _liveLabel,
  _openListbox,
  _optionMissing,
  _ensureChoiceMenuOpen,
  pickFromList,
  pressOption,
  _resolveChoiceOption,
  _cssAttrEscape,
  liveOptionHits,
  CHOICE_MENU_OPEN_TIMEOUT_MS,
  liveOptionIndex,
};
