"use strict";
// Action dispatch seam, extracted from run.js: the HANDLERS table, branch
// primitives (best-effort by invariant — never enter the recovery cascade),
// executeStep, recovery embedding, and agent-override injection.
const pageScripts = require("./page_scripts");
const { interpolate, typedText, leftoverPlaceholders, inputsReferenced } = require("./interpolate");
const { evalOn, countOn, EVAL_TIMED_OUT } = require("./page_eval");
const { capture } = require("./page_geometry");
const {
  PAGE_LOAD_TIMEOUT_MS,
  ACTION_TIMEOUT_MS,
  SECONDARY_ACTION_TIMEOUT_MS,
  DOWNLOAD_WAIT_TIMEOUT_MS,
  DIALOG_WAIT_TIMEOUT_MS,
} = require("./run_config");
const { asObject, asArray, unique, looksNumeric } = require("./step_utils");
const { pollPositive, withDeadline } = require("./assertions");
const { shownAnswer } = require("./tabs");
const { onlyPersonAnswers, otherPopup } = require("./dismiss_patterns");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { DOWNLOAD_ONLY_PLACEHOLDER_RE, resolveUploadPaths } = require("./uploads");
const {
  locatorCandidates,
  resolveStep,
  rootCandidates,
  gateLocator,
  entityRoots,
  pinOnly,
} = require("./resolution");
const {
  parseDateInput,
  formatForDisplay,
  monthDelta,
  parseHeader,
  headerMatches,
  datePickerProbe,
  machineCellSelector,
  dayNumberSelector,
  monthLabel,
  dateFromOffset,
  MAX_NAV_CLICKS,
} = require("./date_picker");
const { ACT_AT_SCORE, isCutLabel, normLabel, matchOption, droppedSymbols, tiedLabels, nearPickNote, nearPickNotes, matchOptions, optionsSummary, optionSelector } = require("./choice");
const {
  PRIMARY,
  markMayHaveActed,
  withLocator,
  withLocatorPair,
  runLocatorStep,
  hasTarget,
  clickFirst,
  checkboxValue,
  walkHoverChain,
  parseDragSelectors,
  parseKeyboardShortcut,
  baseSelector,
  stepWithSelector,
} = require("./locators");

// tab_open/tab_switch/popup are NOT here (see tabs.js): the tab switch they mark already
// happened via resolveStepPage() before executeStep() runs for any step, including these
// markers, so their own handlers really are empty — but they're declared explicitly below,
// not folded into this blanket list, so "no-op step type" isn't read as "nothing happens
// around this step" for the one category where something very much does.
const NOOP_STEP_TYPES = [
  "frame_enter", "frame_exit",
  // "upload_intent" (native-OS-file-picker provenance) never actually reaches this dispatch as
  // its own type in a real skill pack — skill_package_builder_saved_skill.py's
  // _saved_step_to_execution_step collapses it to type "upload" (real handler below) at build
  // time, same value/selector. Kept here only as defensive dead code in case that collapsing
  // rule ever regresses; don't read it as "upload_intent uploads are a no-op" — they aren't.
  "upload_intent", "dialog_appeared",
  "file_chooser_opened", "clipboard_copy", "clipboard_paste",
  // dialog_accept/dialog_dismiss are NOT here — see their real handlers below. Without one,
  // a live alert/confirm/prompt during replay falls back to Playwright's own default (silent
  // auto-DISMISS), the opposite of what a recorded "accept" step expects.
];

// Branch primitives (if_present, try_dismiss, wait_for_one_of): probe an element's presence
// without ever throwing, so callers stay outside the recovery cascade (recoverStep only fires
// on a throw escaping runPlan's per-step try — see Key Invariants). probeSpec is a step-shaped
// object: identity_bundle.signals take priority (resolved like a real target), else a plain
// selector/css_selector/target.css string. Polls up to timeoutMs via the existing pollPositive.
async function probePresent(page, probeSpec, inputs, timeoutMs) {
  const spec = asObject(probeSpec);
  const budget = Math.max(0, Number(timeoutMs) || 0);
  const bundle = asObject(spec.identity_bundle);
  if (asArray(bundle.signals).some(s => s && s.selector)) {
    return pollPositive(async () => {
      try { await resolveStep(page, spec, inputs); return true; } catch (_) { return false; }
    }, budget);
  }
  const selector = baseSelector(spec, inputs);
  if (!selector) return false;
  const candidates = await locatorCandidates(page, spec, inputs, selector);
  if (!candidates.length) return false;
  return pollPositive(async () => {
    for (const locator of candidates) {
      try {
        const n = await countOn(locator);
        if (n !== EVAL_TIMED_OUT && n > 0) return true;
      } catch (_) {}
    }
    return false;
  }, budget);
}

// Interactive handlers (click/fill/...) always resolve PRIMARY via identity_bundle.signals and
// throw immediately if none exist (withLocator never falls back to a bare selector unless
// _explicit_selector is set — see withLocator). Branch bodies are hand-authored/foundation-scope
// steps that typically carry only a plain selector, so force string mode exactly like recovery's
// stepWithSelector does, or the nested action would always fail with "pack must be recompiled".
function resolvableBranchStep(step, inputs) {
  if (!step || step._explicit_selector) return step;
  if (asArray(asObject(step.identity_bundle).signals).some(s => s && s.selector)) return step;
  const selector = baseSelector(step, inputs);
  return selector ? stepWithSelector(step, selector) : step;
}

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

// EZ-87: a dropdown the page fills by itself (handler_hints.choice.kind "shown"). Already showing the value: nothing is
// touched. Else exactly one option with those words is picked and read back; anything else stops the run, so the form is
// never sent with another value. `choice.check` only reads: it stops the run if the value changed, and never sets it.
// Its errors are final (no retry, no recovery), so the form gets this long to draw.
const SHOWN_WAIT_MS = 15000;
const SHOWN_QUIET_MS = 2000;
const SHOWN_ROWS_MS = 8000;
const notSet = (label, want, why) => `"${label}" could not be set to "${want}": ${why}, so the run stopped before the form was sent.`;
async function ensureShownValue(page, step, inputs, choice) {
  const want = interpolate(step.value || "", inputs);
  const same = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase() === want.replace(/\s+/g, " ").trim().toLowerCase();
  const stop = (why, more) => Object.assign(new Error(notSet(choice.group_label, want, why)), { badInput: true, shownValue: true, ...more });
  // The row to press. Several rows can say the same (a "recent" group above the full list): only the person can tell
  // them apart, by what each says and sits under. A kept answer holds only while those rows read exactly as they did.
  const described = async (list, texts, hits) => {
    const said = [];
    for (const i of hits) {
      const under = await evalOn(list.nth(i), pageScripts.rowHeading);
      const words = String(texts[i]).split("\n").map((line) => line.trim()).filter(Boolean).join(", ");
      said.push(under ? `${words}, under "${under}"` : words);
    }
    return said;
  };
  const rowAt = async (list, read) => {
    // Groups of rows can arrive one after another: decide only on rows unchanged for a while, and wait for an answered one.
    const end = Date.now() + SHOWN_ROWS_MS;
    let hits, said, seen, since;
    for (;;) {
      const texts = await read();
      hits = liveOptionHits(want, texts);
      said = await described(list, texts, hits);
      if (JSON.stringify(said) !== seen) { seen = JSON.stringify(said); since = Date.now(); }
      const answered = step._pick_answer == null || said.includes(step._pick_answer);
      if ((answered && Date.now() - since >= SHOWN_QUIET_MS) || Date.now() >= end) break;
      await page.waitForTimeout(500);
    }
    if (!hits.length) throw stop("the list does not show it");
    // Rows that read the same can be told apart only by place, which is asked but never kept.
    const alike = new Set(said).size < said.length;
    const rows = alike ? said.map((line, n) => `${line} (number ${n + 1} from the top)`) : said;
    const key = `${want} rows ${crypto.createHash("sha1").update(JSON.stringify([want, [...rows].sort()])).digest("hex")}`;
    const kept = step._saved_rows ? step._saved_rows(key, want) : { exact: null, any: [] };
    // Once someone has said which row, a lone row is pressed only if it is that one: the other may not be there yet.
    if (rows.length === 1 && step._pick_answer == null && !kept.any.length) return hits[0];
    const answer = step._pick_answer != null ? step._pick_answer
      : rows.length === 1 ? kept.any.find((row) => row === rows[0]) : !alike && kept.exact;
    if (rows.includes(answer)) {
      if (step._pick_answer == null) step._pick_note = `I picked "${answer}" from the list, as you chose.`;
      return hits[rows.indexOf(answer)];
    }
    const times = rows.length === 1 ? "once, not as it did before" : `${rows.length} times`;
    throw stop(`the list shows it ${times}`, {
      tiedLabels: rows, pickAsked: key, noMemory: alike,
      pickText: `The list for "${choice.group_label}" shows "${want}" ${times}. Which one should be picked?`,
    });
  };
  const act = async (box) => {
    // Search text left in a drawn dropdown is not a choice, and leaving the box drops it: only read it once left.
    const shows = async () => {
      await box.blur({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
      return evalOn(box, pageScripts.shownValue);
    };
    const settles = () => pollPositive(async () => same(await shows()), CHOICE_MENU_OPEN_TIMEOUT_MS);
    if (choice.check) {
      if (!await settles()) throw stop("it no longer shows that");
      return;
    }
    if (same(await shows())) return;
    // Once the dropdown was touched, an error is final: a second try could read a half-made pick as done.
    let touched = false;
    let typedIn = null;
    try {
      const listed = await evalOn(box, pageScripts.selectOptionLabels);
      if (choice.button) {
        // A list button: its choices are whatever it opens (menu items or options), in the page, not inside it.
        const items = page.getByRole("option").or(page.getByRole("menuitem")).or(page.getByRole("menuitemradio"));
        const shown = async () => liveOptionHits(want, await items.allInnerTexts()).length > 0;
        const found = () => pollPositive(shown, CHOICE_MENU_OPEN_TIMEOUT_MS);
        const press = () => box.click({ timeout: ACTION_TIMEOUT_MS });
        await press();
        touched = true;
        // A question leaves the list open, and then that press closed it: press once more. The button says whether its
        // list is open; other menus on the page say nothing, so without that only the wanted row or a search box counts.
        const isOpen = async () => {
          const said = await box.getAttribute("aria-expanded");
          return said === "true" || (said === null && (await shown() || await countOn(page.locator("input:focus")) === 1));
        };
        if (!await pollPositive(isOpen, CHOICE_MENU_OPEN_TIMEOUT_MS)) await press();
        // A long list shows only some choices until it is searched, in the box that opened with the cursor in it.
        if (!await found()) {
          typedIn = page.locator("input:focus");
          if (await typedIn.fill(want, { timeout: SECONDARY_ACTION_TIMEOUT_MS }).then(() => true, () => false)) await found();
        }
        await items.nth(await rowAt(items, () => items.allInnerTexts())).click({ timeout: ACTION_TIMEOUT_MS });
      } else if (listed) {
        const at = await rowAt(box.locator("option"), () => evalOn(box, pageScripts.selectOptionLabels));
        touched = true;
        await box.selectOption({ index: at }, { timeout: ACTION_TIMEOUT_MS });
      } else {
        const listOf = async () => (await box.getAttribute("aria-controls")) || (await box.getAttribute("aria-owns"));
        // The control's own list when it names one, looked for in its own frame.
        const options = async () => {
          const id = await listOf();
          const root = box.locator("xpath=ancestor::html");
          return (id ? root.locator(`[id=${JSON.stringify(id)}]`) : root.locator("role=listbox")).getByRole("option");
        };
        const opened = async () => (await options()).first().waitFor({ state: "visible", timeout: CHOICE_MENU_OPEN_TIMEOUT_MS })
          .then(() => true, () => false);
        await box.click({ timeout: ACTION_TIMEOUT_MS });
        touched = true;
        if (!await opened()) {
          await box.press("ArrowDown", { timeout: SECONDARY_ACTION_TIMEOUT_MS });
          await opened();
        }
        const find = async () => liveOptionHits(want, await (await options()).allInnerTexts()).length > 0;
        if (!await find()) {
          // A long list shows only some choices until it is searched (a box that can't be typed in refuses the fill).
          typedIn = box;
          if (await box.fill(want, { timeout: ACTION_TIMEOUT_MS }).then(() => true, () => false)) {
            await opened();
            await pollPositive(find, CHOICE_MENU_OPEN_TIMEOUT_MS);
          }
        }
        const list = await options();
        await list.nth(await rowAt(list, () => list.allInnerTexts())).click({ timeout: ACTION_TIMEOUT_MS });
      }
      if (!await settles()) throw stop("it was picked but the dropdown does not show it");
    } catch (err) {
      if (!touched) throw err;
      if (typedIn) {
        await typedIn.fill("", { timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
        await typedIn.blur({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
      }
      // mayHaveActed: the settle retry must not run this again on a box we typed in.
      throw Object.assign(err.shownValue ? err : stop("the dropdown could not be used"), { mayHaveActed: true });
    }
  };
  if (!choice.button) return withLocator(page, step, inputs, PRIMARY, SHOWN_WAIT_MS, (locator) => act(locator.first()));
  // The button's recorded name holds the old value, so it is found by its caption alone, and must be the only one.
  // shortcut: the top page only; a list button inside a frame stops the run.
  const button = page.getByRole("button", { name: new RegExp(`^${choice.group_label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s`) });
  if (!await pollPositive(async () => (await countOn(button)) === 1, SHOWN_WAIT_MS)) {
    throw stop("the page does not show exactly one such list");
  }
  await act(button);
}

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
    // badInput (see run.js's primaryErr.badInput check, and locators.js's identical existing
    // upload-handler pattern): no amount of re-resolving the element fixes a value that doesn't
    // match any recorded option -- fail straight through instead of burning Tier 3+ LLM recovery
    // on a mistake this message already explains.
    // Not acted on, but named: a near match below ACT_AT_SCORE, or a tie. Whether to ask is run.js's decision.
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
// run.js decides whether to ask. A step that cannot be undone takes nothing but the recorded words.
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

// Runs a branch body best-effort: each nested step's own failure is swallowed so the branch
// never escalates to recovery — a failed cookie-banner dismissal should not burn a paid Tier
// 3/4 recovery cycle. Nested steps use the same flat runtime step shape as top-level steps.
async function runBranchBody(page, steps, inputs, ctx) {
  for (const nested of asArray(steps)) {
    if (!nested || typeof nested !== "object") continue;
    try {
      await executeStep(page, resolvableBranchStep(nested, inputs), inputs, ctx);
    } catch (_) {
      // best-effort — do not propagate; branch bodies never enter Tier 1-4 recovery.
    }
  }
}

// --- date_pick adapter: the Playwright-touching half of date_picker.js's pure math -----------
// See CLAUDE.md's date-picker plan. Typed-first (works for native <input type=date> and most
// custom widgets outright); grid fallback only for a compiled custom-calendar step
// (handler_hints.control_kind === "date_picker") whose typed attempt didn't stick.

function _pad2(n) {
  return String(n).padStart(2, "0");
}

function _isoFor(parsed) {
  const datePart = `${parsed.year}-${_pad2(parsed.month)}-${_pad2(parsed.day)}`;
  return parsed.hour != null ? `${datePart}T${_pad2(parsed.hour)}:${_pad2(parsed.minute)}` : datePart;
}

// Mirrors assertions.js's own value_equals tolerance (normalized-exact, else "field contains
// expected"). This IS the post-condition for a native/anchored-field date_pick — there is no
// compile-time value_equals assertion behind it (date_picker.py never emits one; a literal
// recorded date would fail VERIFY for every caller-supplied date other than the one recorded),
// so a false result here must fail the step, not just steer the typed-vs-grid decision.
//
// trustIsoEquality defaults true for native <input type=date>, where fill()'s value IS raw ISO
// — a real signal the browser accepted it. For a custom widget (isCustomPicker at the call site)
// with no compiled display_format, raw ISO text landing back in the field proves nothing: it's
// just our own literal fill() echoed unparsed, not evidence the widget registered that date (see
// handlers.js's date_pick handler for the jQuery-UI-shaped case this was found against — a plain
// text field that happily holds any string typed into it). Callers for that case pass false so an
// unverifiable typed attempt correctly falls through to the grid strategy instead of a false pass.
function _dateValueMatches(actual, parsed, displayFormat, { trustIsoEquality = true } = {}) {
  const normalized = String(actual || "").trim().toLowerCase();
  if (!normalized) return false;
  if (trustIsoEquality && normalized === _isoFor(parsed).toLowerCase()) return true;
  const formatted = formatForDisplay(parsed, displayFormat || "");
  if (!formatted) return false;
  const normFormatted = formatted.toLowerCase();
  return normalized === normFormatted || normalized.includes(normFormatted);
}

// Every other handler acts through withLocator, which gates via gateLocator() before touching
// the page (visible -> RAF-stable -> enabled). The calendar-grid driver below acts directly on
// root.locator(...) instead, since it isn't walking the identity-bundle resolution path — but
// jQuery UI (and calendar widgets generally) fully replace the header+day-grid DOM on every nav
// click, so an un-gated click can race that replace. Reuse the same gate here rather than
// inventing a second stability mechanism.
async function _gatedClick(locator, step, timeout) {
  await gateLocator(locator, step).catch(() => {});
  await locator.click({ timeout });
}

// The one cell for the asked day, or a refusal. A day number also fits the neighbouring months' days, so with the month
// known the cell must sit in that month's own block: the smallest part of the calendar around the heading (or the whole
// grid, when lists set the month) that holds a 15, the number no neighbouring month ever lends. With the month not known,
// only a number shown once is taken.
async function _dayCell(root, cellScope, hints, day, monthProven) {
  const refuse = (why) => new Error(`${why}, so no day was clicked.`);
  const shown = (scope, n) => scope.locator(`:text-is("${n}")`).filter({ visible: true });
  const cells = cellScope.locator(dayNumberSelector(day)).filter({ visible: true });
  await cells.first().waitFor({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
  if (monthProven) {
    const heading = hints.header ? root.locator(hints.header).first() : null;
    for (let up = 1; up <= (heading ? 8 : 1); up++) {
      const block = heading ? heading.locator(`xpath=ancestor::*[${up}]`) : cellScope;
      const months = await countOn(shown(block, 15));
      if (months === 0) continue;
      if (months !== 1) break; // several months under one heading, or no answer
      // One month: a second cell with this number is the month before's (late days) or the month after's (early days).
      const own = day < 15 ? shown(block, day).first() : shown(block, day).last();
      const cell = own.and(cells);
      if (await countOn(cell) !== 1) throw refuse(`Day ${day} cannot be picked in the calendar`);
      return cell;
    }
  }
  // Days that cannot be picked count too: the asked one may be among them, and the other is another month's.
  const matches = await countOn(shown(cellScope, day));
  if (matches === EVAL_TIMED_OUT || matches > 1) {
    throw refuse(`The calendar shows more than one day ${day} and nothing says which month each is in`);
  }
  return cells.first();
}

// Drives one root's calendar grid to the target date: open (unless the grid's already up, as on
// a range's second leg) -> nav to the target month, bounded and boundary-aware -> click the day
// cell, preferring a machine-readable attribute rebuilt for THIS date over the recorded (and only
// ever valid for the recording's own day) cell selector -> optional time option for a datetime.
async function _driveDatePickerGrid(root, parsed, hints, step) {
  if (hints.role !== "range_end" && hints.open) {
    const probe = datePickerProbe(hints);
    const alreadyOpen = probe
      ? await root.locator(probe).first().isVisible().catch(() => false)
      : false;
    if (!alreadyOpen) {
      await _gatedClick(root.locator(hints.open).first(), step, ACTION_TIMEOUT_MS);
    }
  }
  const probe = datePickerProbe(hints);
  if (probe) {
    await root.locator(probe).first().waitFor({ state: "visible", timeout: ACTION_TIMEOUT_MS });
  }

  let monthProven = false; // something on the calendar says it is on the target month
  if (hints.year_select || hints.month_select) {
    // react-datepicker's showMonthDropdown/showYearDropdown mode and equivalents (MUI's, Ant
    // Design's year-picker views) — month/year navigation is a pair of native <select>s, not
    // click-through prev/next buttons. selectOption by LABEL, never by value: the option's raw
    // value isn't standardized across libraries (react-datepicker's month value is 0-indexed;
    // others use 1-indexed or the month name itself), but every one of them renders a real
    // English month name / year number as the visible option text.
    let listsSet = true;
    if (hints.year_select) {
      await root.locator(hints.year_select).first()
        .selectOption({ label: String(parsed.year) }, { timeout: SECONDARY_ACTION_TIMEOUT_MS })
        .catch(() => { listsSet = false; }); // best-effort nav — the day-cell click below is what actually throws on failure
    }
    if (hints.month_select) {
      const label = monthLabel(parsed.month);
      if (label) {
        await root.locator(hints.month_select).first()
          .selectOption({ label }, { timeout: SECONDARY_ACTION_TIMEOUT_MS })
          .catch(() => { listsSet = false; });
      }
    }
    // With no heading to read the month from, a list that could not be set means the day would be clicked in whatever
    // month shows: stop instead (MD-04 review).
    if (!listsSet && !hints.header) {
      throw new Error("The calendar's year or month list could not be set, and nothing on the page shows which month it is on, so no date was set.");
    }
    monthProven = Boolean(listsSet && hints.year_select && hints.month_select);
  } else if (hints.header && (hints.next || hints.prev)) {
    for (let i = 0; i < MAX_NAV_CLICKS; i++) {
      const headerText = await root.locator(hints.header).first()
        .innerText({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => "");
      const delta = monthDelta(headerText, parsed.year, parsed.month);
      if (delta === null || delta === 0) break; // unparseable header, or already on target month
      const navSelector = delta > 0 ? hints.next : hints.prev;
      if (!navSelector) break;
      await _gatedClick(root.locator(navSelector).first(), step, SECONDARY_ACTION_TIMEOUT_MS);
      // A disabled min/max boundary means this click did nothing — stop rather than loop until
      // MAX_NAV_CLICKS on a header that will never reach the target.
      const after = await root.locator(hints.header).first()
        .innerText({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => "");
      if (after === headerText) break;
    }
  }

  // Never click a day on a calendar that is showing another month: the day number is right, the date is not.
  if (hints.header) {
    const shown = await root.locator(hints.header).first()
      .innerText({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => "");
    if (!headerMatches(shown, parsed.year, parsed.month)) {
      const now = parseHeader(shown);
      throw new Error(`The calendar shows ${monthLabel(now.month)} ${now.year}, not ${monthLabel(parsed.month)} ${parsed.year}.`);
    }
    if (parseHeader(shown)) monthProven = true;
  }

  const cellScope = hints.grid ? root.locator(hints.grid) : root;
  const machineSelector = machineCellSelector(hints.cell_attr, _isoFor(parsed).slice(0, 10));
  let cellClicked = false;
  if (machineSelector) {
    try {
      const cell = cellScope.locator(machineSelector).first();
      await evalOn(cell, pageScripts.markDateSource, false, SECONDARY_ACTION_TIMEOUT_MS).catch(() => {});
      await _gatedClick(cell, step, SECONDARY_ACTION_TIMEOUT_MS);
      cellClicked = true;
    } catch (_) { /* fall through to the day-number strategy */ }
  }
  if (!cellClicked) {
    // The cells carry their dates, the asked one is not there, and the month is not known: that number is another month's.
    if (machineSelector && !monthProven) {
      throw new Error(`The calendar does not show ${_isoFor(parsed).slice(0, 10)}, so no day was clicked.`);
    }
    const cell = await _dayCell(root, cellScope, hints, parsed.day, monthProven);
    await evalOn(cell, pageScripts.markDateSource, false, SECONDARY_ACTION_TIMEOUT_MS).catch(() => {});
    await _gatedClick(cell, step, SECONDARY_ACTION_TIMEOUT_MS);
  }

  if (hints.kind === "datetime" && hints.time_option) {
    await cellScope.locator(`:text-is(${JSON.stringify(hints.time_option)})`).first()
      .click({ timeout: SECONDARY_ACTION_TIMEOUT_MS })
      .catch(() => {}); // best-effort — the day-cell click above already landed the date itself
  }
}

async function _runDatePickerGrid(page, step, inputs, parsed, hints) {
  const roots = await rootCandidates(page, step, inputs);
  if (!roots.length) {
    throw new Error("date_pick: containing frame could not be located");
  }
  let lastErr = null;
  for (const root of roots) {
    try {
      await _driveDatePickerGrid(root, parsed, hints, step);
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  throw markMayHaveActed(lastErr || new Error("date_pick: calendar grid could not be driven"));
}

// Shared by the check/assert handlers below — see their comment for why they're one function.
async function _evaluateCheckLikeStep(page, step, inputs) {
  const kind = String(step.kind || "").toLowerCase();
  const timeout = Number(step.timeout) || SECONDARY_ACTION_TIMEOUT_MS;

  if (kind === "url") {
    const pattern = interpolate(step.pattern || "", inputs);
    if (!pattern) throw new Error(`${step.type} step has no URL pattern to check`);
    let re;
    try { re = new RegExp(pattern); } catch (e) {
      throw new Error(`${step.type} step's URL pattern isn't a valid pattern: ${pattern}`);
    }
    const ok = await pollPositive(() => re.test(page.url()), timeout);
    if (!ok) throw new Error(`URL check failed: ${page.url()} does not match ${pattern}`);
    return;
  }

  if (kind === "url_exact") {
    const url = interpolate(step.url || "", inputs);
    if (!url) throw new Error(`${step.type} step has no exact URL to check`);
    const ok = await pollPositive(() => page.url() === url, timeout);
    if (!ok) throw new Error(`URL check failed: ${page.url()} is not ${url}`);
    return;
  }

  if (kind === "selector") {
    const selector = interpolate(step.selector || "", inputs);
    if (!selector) throw new Error(`${step.type} step has no element selector to check`);
    await withLocator(page, step, inputs, selector, timeout, async locator => locator.first());
    return;
  }

  if (kind === "text") {
    const selector = interpolate(step.selector || "", inputs);
    const expected = interpolate(step.text || "", inputs);
    if (!selector) throw new Error(`${step.type} step has no element selector to read text from`);
    if (!expected) throw new Error(`${step.type} step has no expected text to check for`);
    let actual;
    try {
      actual = await withLocator(page, step, inputs, selector, timeout, locator =>
        locator.first().innerText({ timeout }));
    } catch (e) {
      throw new Error(`${step.type} text: element not found (${selector})`);
    }
    if (!actual.includes(expected)) {
      throw new Error(`${step.type} text: "${actual}" does not include "${expected}"`);
    }
    return;
  }

  // "snapshot" is not implemented at runtime (no visual-diff engine here) and anything else is
  // a compiler/runtime version mismatch — either way, refuse rather than silently passing.
  throw new Error(`${step.type} step has an unsupported check type "${kind || "(none)"}" — republish this skill`);
}

// wait_until: default and ceiling for one wait. The ceiling keeps a single wait well inside the
// ~210 s a whole MCP call may run (server.js EXECUTION_DEADLINE_MS).
const WAIT_UNTIL_DEFAULT_MS = 30000;
const WAIT_UNTIL_MAX_MS = 120000;

// A click, plus the page's own word on where it went. A click Playwright dispatched can still land on something else (a
// banner in front) or on nothing, and a step that clicked nothing must not be reported as done. Only a click that
// demonstrably went elsewhere, or nowhere, fails; a reply that cannot be read (the page moved on, the element is gone,
// the frame is cross-origin) is not a verdict. `clickNotReceived` makes withLocator surface it at once instead of
// re-clicking: a retry would click the thing in front again.
async function clickWithWitness(locator, press = {}) {
  const target = locator.first();
  // A layer of the element's own control in front of it (EZ-40): press where a person would; the control gets the click.
  const own = await evalOn(target, pageScripts.coveredByOwnControl, undefined, 800).catch(() => false);
  const armed = await evalOn(target, pageScripts.armClickWitness, own === true, 800).catch(() => EVAL_TIMED_OUT);
  let seen = null;
  const readWitness = async () => { if (armed === true) seen = await evalOn(target, pageScripts.readClickWitness, undefined, 800).catch(() => null); };
  let sent = false; // a slow page is on its way: the witness was read while the clicked page was still there
  await clickFirst(locator, own === true && armed === true ? { ...press, timeout: ACTION_TIMEOUT_MS, force: true } : { ...press, timeout: ACTION_TIMEOUT_MS },
    async () => { sent = true; await readWitness(); });
  if (!sent) await readWitness();
  if (seen && seen.state === "elsewhere") {
    throw Object.assign(markMayHaveActed(new Error(`The click did not reach the button: ${seen.where} intercepts pointer events there.`)), { clickNotReceived: true });
  }
  if (seen && seen.state === "none") {
    throw Object.assign(new Error("The click did not reach the button: nothing in the page received it (something intercepts pointer events)."), { clickNotReceived: true });
  }
}

// A radio drawn by its own label (the input hidden or tucked behind it) is pressed on that label, as a person does; a
// click aimed at the input itself is "intercepted" by the label. Anything else covering the input still fails as before.
async function clickRadio(locator) {
  const target = locator.first();
  const via = await evalOn(target, pageScripts.coveringOwnLabel, undefined, 800).catch(() => null);
  const label = via && via.wrap ? target.locator("xpath=ancestor::label[1]")
    : via && via.forId ? target.locator(`xpath=ancestor::*[last()]//label[@for="${via.forId}"]`)
      : null;
  await clickWithWitness(label || locator);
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

const MAX_REPEAT_CLICKS = 200;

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
  // Several fitted and the person named one: only the row that reads exactly so (resolution.js::entityRoots).
  const s = !answered || confirmedPick(step) ? step : { ...step, entity_binding: { container_selector: '[role="option"]',
    identifier: String(step._pick_answer), match: "contains", self_target: true, confirmed: true } };
  try {
    await pressSuggestion(page, s, inputs, name);
  } catch (err) {
    if (!answered && !err.mayHaveActed && (err.entitySeveral || err.ambiguous)) await nameTiedRows(page, s, inputs, err);
    throw err;
  }
}

// The rows that fit, in their own words, for the question a watched run asks (run.js::askWhichOption). Nothing is added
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

// True when a read returned exactly the words of the heading it was recorded on, and is named after them.
function readOnlyTitle(step, name, value) {
  if (asObject(step.extract).heading_ok === true) return false; // the person said the heading is the value they want (BUG-31)
  const fp = asObject(asObject(step.identity_bundle).fingerprint);
  const got = String(value);
  const slug = got.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/, "");
  return /^(h[1-6]|b|strong|th|caption|legend|dt)$/i.test(fp.tag || "") && got.includes(" ")
    && got === fp.inner_text && slug === name.replace(/_\d+$/, "");
}

// A list that reads under half the rows the recording saw is said, not failed: the page may have changed, and the run
// must not say "finished" with a short list in silence (EZ-51). `spec.recorded_rows` is set by the compiler.
function noteShortRead(ctx, spec, value) {
  const recorded = Number(spec.recorded_rows) || 0;
  const got = Array.isArray(value) ? value.length : 0;
  if (recorded > 0 && got * 2 < recorded) noteRun(ctx, `A list read ${got} row${got === 1 ? "" : "s"}, but ${recorded} were recorded. Check the list on the page.`);
}

// One plain warning in the run's notes (shown with the run result), added once.
function noteRun(ctx, note) {
  if (!ctx || !ctx.runKeep || ctx.runKeep.warnings.includes(note)) return;
  ctx.runKeep.warnings.push(note);
}

const HANDLERS = {
  wait: async (page, step) => {
    await page.waitForTimeout(Math.min(Number(step.ms) || 250, 1000));
  },

  navigate: async (page, step, inputs) => {
    const url = interpolate(step.url || "", inputs);
    // A well-formed {{id}} with no value is blanked by interpolate(), so it never shows up as leftover: name it here.
    const left = [...leftoverPlaceholders(url),
      ...inputsReferenced({ url: step.url || "" }, inputs).filter((r) => r.empty).map((r) => `{{${r.id}}}`)];
    if (left.length) {
      // Fail before opening anything, and never retry: no amount of waiting fills in a value that does not exist.
      throw Object.assign(
        new Error(`This step's address refers to ${left.join(", ")}, which has no value, so it was not opened. Edit the step's address or supply that value.`),
        { badInput: true },
      );
    }
    await page.goto(url, { timeout: PAGE_LOAD_TIMEOUT_MS, waitUntil: "domcontentloaded" });
  },

  // Browser Back/Forward recorded by the recorder's CDP navigation-history tracking.
  // The dispatched `page` is already the resolved target tab (resolveStepPage ran before
  // executeStep), so history navigation replays on exactly the tab where it was performed —
  // never rewritten to a guessed URL. step.url carries the URL the recorder observed AFTER
  // the navigation; it's informational only (editor display / debugging), not navigated to.
  browser_back: async (page) => {
    await page.goBack({ timeout: PAGE_LOAD_TIMEOUT_MS, waitUntil: "domcontentloaded" });
  },

  browser_forward: async (page) => {
    await page.goForward({ timeout: PAGE_LOAD_TIMEOUT_MS, waitUntil: "domcontentloaded" });
  },

  scroll: async (page, step, inputs) => {
    if (hasTarget(step, inputs)) {
      await withLocator(page, step, inputs, PRIMARY, 0, async locator => {
        await locator.first().scrollIntoViewIfNeeded({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
      }).catch(() => {});
    } else {
      const deltaX = Number(step.delta_x) || 0;
      const deltaY = Number(step.delta_y) || 0;
      await evalOn(page, pageScripts.scrollBy, [deltaX, deltaY]);
    }
  },

  fill: async (page, step, inputs) => {
    const text = typedText(step.value, inputs);
    await runLocatorStep(page, step, inputs, locator => {
      return locator.fill(text, { timeout: ACTION_TIMEOUT_MS });
    });
  },

  type: async (page, step, inputs) => {
    const text = typedText(step.value, inputs);
    await runLocatorStep(page, step, inputs, locator => {
      return locator.fill(text, { timeout: ACTION_TIMEOUT_MS });
    });
  },

  // A click the person repeated on purpose ("Add Element" x 50): the compiled step carries `count`. Each click resolves
  // afresh (the page changes under it) and goes through the same click-received check as a single click, with a short
  // pause so the page can react. Capped, and one failed click stops the run: never "most of them". Once one press was made,
  // `partlyDone` keeps the settle retry and recovery from starting the count over (run.js, cascade.js).
  repeat_click: async (page, step, inputs) => {
    const count = Math.max(1, Math.min(Number(step.count) || 1, MAX_REPEAT_CLICKS));
    for (let n = 0; n < count; n++) {
      try { await HANDLERS.click(page, step, inputs); } catch (err) {
        if (n > 0) Object.assign(markMayHaveActed(err), { partlyDone: true, entityAbsent: false });
        throw err;
      }
      if (n < count - 1) await page.waitForTimeout(60);
    }
  },

  click: async (page, step, inputs) => {
    const hints = asObject(step.handler_hints);
    // A confirmed pick with its words given up (PG-22) is still a pick from a list that may be filling.
    const fromList = confirmedPick(step) && step.entity_binding.match === "contains" && /role="?option/.test(step.entity_binding.container_selector);
    if (hints.suggestion_input || hints.suggestion_text || fromList) { await pickSuggestion(page, step, inputs, hints.suggestion_input); return; }
    // A pick that follows the words typed before it, with no words found: never a click on the recorded option (MD-22).
    if (hints.suggestion_after_typed === true) throw Object.assign(new Error("The words to pick from the list could not be found, so nothing was picked. Build the workflow again."), { badInput: true });
    await walkHoverChain(page, step, inputs);
    // Recorded as opened in a new tab: the same press here, so the steps recorded on that tab find it.
    const press = hints.new_tab ? { modifiers: ["ControlOrMeta"] } : undefined;
    await withLocator(page, step, inputs, PRIMARY, 0, locator => clickWithWitness(locator, press));
  },

  // Read one value off the page into a named output. The target comes from the recording, like any
  // click: the same identity bundle, the same resolution walk, the same recovery cascade. Nothing
  // is clicked; the value is written to `inputs[output_name]`, where later steps read it as
  // {{output_name}} and the run reports it back to the caller.
  extract: async (page, step, inputs, ctx) => {
    const name = String(step.output_name || "").trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) {
      throw Object.assign(new Error(`This extract step has no valid output name ("${name}").`), { badInput: true });
    }
    const spec = asObject(step.extract);
    // "The whole list" (BUG-04): the one item recorded is not looked for, its list is, by the rows' own selector. Only on
    // the page itself; a list inside a frame keeps the ordinary path.
    if (spec.shape === "rows" && spec.whole_list === true && spec.rows_selector && !asArray(asObject(step.identity_bundle).frame_chain).length) {
      inputs[name] = await readExtractRows(page.locator(String(spec.rows_selector)).first(), spec);
      noteShortRead(ctx, spec, inputs[name]);
      return;
    }
    // "This column of the row that shows the typed name" (BUG-20): the row is found by its words, exactly one, and the
    // cell is the one under the column's header, so a re-sorted table still gives the right cell. Page only: a table
    // inside a frame keeps the ordinary path.
    if (spec.column && asObject(step.entity_binding).identifier && !asArray(asObject(step.identity_bundle).frame_chain).length) {
      inputs[name] = await readRowCell(page, step, inputs, String(spec.column));
      return;
    }
    let readFrom = null;
    try {
      await runLocatorStep(page, step, inputs, async locator => {
        readFrom = locator.first();
        inputs[name] = await readExtract(readFrom, asObject(step.extract), inputs);
      });
    } catch (err) {
      // An empty element has no size, so it never counts as visible and the wait ran out ("didn't respond in time").
      // If the one element the recording points at is there and holds nothing, say that instead (BUILD-107 (3)).
      // Its value is never used: an element that could not be seen is not read.
      if (err && !err.badInput && !err.ambiguous && !step._explicit_selector) {
        const loc = await resolveStep(page, step, inputs).catch(() => null);
        if (loc) {
          let empty = null;
          await readExtract(loc.first(), asObject(step.extract), inputs).catch((e) => { if (e && e.emptyValue) empty = e; });
          if (empty) throw empty;
        }
      }
      throw err;
    }
    noteShortRead(ctx, asObject(step.extract), inputs[name]);
    // A run that gets the title's own words back read nothing under it, and must not say "finished" (BUG-03).
    // A heading with nothing under it (a page that has only the heading) is the whole answer, so it is a result (BUG-31).
    if (readOnlyTitle(step, name, inputs[name])
      && !(readFrom && await evalOn(readFrom, pageScripts.hasContentUnder, undefined, 800).then((under) => under === false, () => false))) {
      const title = String(inputs[name]);
      delete inputs[name];
      throw Object.assign(new Error(`This step only read the title "${title}", not what is under it.`), { badInput: true });
    }
  },

  dblclick: async (page, step, inputs) => {
    await runLocatorStep(page, step, inputs, locator => {
      return locator.dblclick({ timeout: ACTION_TIMEOUT_MS });
    });
  },

  right_click: async (page, step, inputs) => {
    await runLocatorStep(page, step, inputs, locator => {
      return locator.click({ button: "right", timeout: ACTION_TIMEOUT_MS });
    });
  },

  hover: async (page, step, inputs) => {
    await runLocatorStep(page, step, inputs, locator => {
      return locator.hover({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
    });
  },

  select: async (page, step, inputs) => {
    const choice = _choiceHints(step);
    // Every error is final: recovery's plain address could land on another box that already shows the value.
    if (choice && choice.kind === "shown") {
      return ensureShownValue(page, step, inputs, choice).catch((e) => {
        if (!e.shownValue) e.message = `${notSet(choice.group_label, interpolate(step.value || "", inputs), "it could not be found or used")} (${e.message})`;
        throw Object.assign(e, { badInput: true, shownValue: true });
      });
    }
    if (choice) {
      const option = _dropdownOption(step, inputs, choice);
      // A native <select>'s own option VALUES are library/site-specific and unguessable (see
      // date_picker.js's monthLabel for the identical reasoning on month dropdowns); every
      // library still renders a human-readable label, so selecting by label sidesteps that.
      await runLocatorStep(page, step, inputs, async (locator) => {
        const pick = (label) => locator.selectOption({ label }, { timeout: ACTION_TIMEOUT_MS });
        try { await pick(option.label); } catch (err) {
          const texts = await evalOn(locator.first(), pageScripts.selectOptionLabels, undefined, 800).catch(() => null);
          const words = (t) => String(t || "").replace(/\s+/g, " ").trim();
          if (!Array.isArray(texts) || texts.some((t) => words(t) === words(option.label))) throw err; // it is there: something else failed
          let label;
          // Final, as a choice missing from this kind of list always was: its options are all on the page.
          try { label = _liveLabel(step, inputs, choice, option, texts); } catch (e) { throw Object.assign(e, { badInput: true }); }
          await pick(label);
        }
      });
      return;
    }
    await runLocatorStep(page, step, inputs, locator => {
      return locator.selectOption(interpolate(step.value || "", inputs), { timeout: ACTION_TIMEOUT_MS });
    });
  },

  select_option: async (page, step, inputs) => {
    const choice = _choiceHints(step);
    // An ARIA listbox item (kind "aria_listbox") is a plain element with role="option", not a
    // native <select> -- .selectOption() only works on the latter. Click the matched option's
    // own recorded selector instead, the same way set_radio acts on an ARIA radio's own element.
    if (choice && choice.kind === "aria_listbox") {
      const option = _dropdownOption(step, inputs, choice);
      // A popup listbox's options exist only while its menu is open, and the click that opens it
      // is not a recorded step (it lands on a role-less container the recorder discards as noise).
      // Open it here when it isn't already, or the option below can only ever miss.
      let listbox = await _openListbox(page, choice);
      if (!listbox) {
        await _ensureChoiceMenuOpen(page, choice, option);
        listbox = await _openListbox(page, choice);
      }
      if (listbox) {
        await runLocatorStep(page, stepWithSelector(step, listbox), inputs, (_first, boxes) => pickFromList(step, inputs, choice, boxes, option));
        return;
      }
      if (!option.selector) throw _optionMissing(option.label, []);
      // No list the page names as one: the recorded option address is all there is.
      const targetStep = stepWithSelector(step, option.selector);
      await runLocatorStep(page, targetStep, inputs, locator => {
        return pressOption(locator, option.label);
      });
      return;
    }
    await HANDLERS.select(page, step, inputs);
  },

  focus: async (page, step, inputs) => {
    if (hasTarget(step, inputs)) {
      await withLocator(page, step, inputs, PRIMARY, 0, async locator => {
        const first = locator.first();
        try {
          await first.click({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
        } catch (_) {
          await first.focus({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
        }
      });
    }
  },

  set_checkbox: async (page, step, inputs) => {
    const choice = _choiceHints(step);
    // Every compiled checkbox-GROUP choice is multi (compiler/choice.py::collapse_choice_group_runs
    // always sets multi=true) -- a standalone checkbox ("I agree") never gets a choice_context at
    // all (bridge.js requires >= 2 group members), so it always falls through to today's behavior
    // below unchanged.
    if (choice && choice.multi) {
      // Read the raw input directly rather than through interpolate(): a checkbox group's answer
      // is a LIST, and interpolate() only substitutes {{var}} inside a string template.
      const rawValue = step.input_binding ? inputs[step.input_binding] : undefined;
      const how = { strict: step._strict_pick === true, minScore: ACT_AT_SCORE };
      const picked = matchOptions(rawValue, choice.options, how);
      step._pick_note = nearPickNotes(rawValue, choice.options, how).join(" ") || null;
      if (picked === null) {
        throw Object.assign(
          new Error(
            `${JSON.stringify(rawValue)} is not a valid subset of: ${optionsSummary(choice.options)}`,
          ),
          { badInput: true },
        );
      }
      const pickedValues = new Set(picked.map(o => o.value));
      for (const opt of choice.options) {
        if (!opt.selector) continue;
        const checked = pickedValues.has(opt.value);
        await runLocatorStep(page, stepWithSelector(step, optionSelector(opt, choice)), inputs, locator => {
          return locator.setChecked(checked, { timeout: ACTION_TIMEOUT_MS });
        });
      }
      return;
    }
    await runLocatorStep(page, step, inputs, locator => {
      return locator.setChecked(checkboxValue(step, inputs), { timeout: ACTION_TIMEOUT_MS });
    });
  },

  set_radio: async (page, step, inputs) => {
    const choice = _choiceHints(step);
    if (choice) {
      const { option } = _resolveChoiceOption(step, inputs, choice);
      // Recorded per-option selector first; a group_key + value fallback for the rare case a
      // recorded selector no longer resolves (mirrors identity_bundle's own primary+fallback
      // pattern, scoped to what a radio group actually needs: name+value is a stable enough
      // native-HTML identity that doesn't depend on any one selector engine).
      const fallback = choice.group_key
        ? `input[type="radio"][name="${_cssAttrEscape(choice.group_key)}"][value="${_cssAttrEscape(option.value)}"]`
        : "";
      const selector = optionSelector(option, choice) || fallback;
      if (!selector) throw new Error(`No selector available for option "${option.label || option.value}"`);
      await runLocatorStep(page, stepWithSelector(step, selector), inputs, locator => clickRadio(locator));
      return;
    }
    await runLocatorStep(page, step, inputs, locator => clickRadio(locator));
  },

  date_pick: async (page, step, inputs, ctx) => {
    const hints = asObject(asObject(step.handler_hints).date_picker);
    // A relative date ("always today", "a week from today"): the author said the recorded date was
    // only ever an offset from the day it was recorded, so the date is worked out now, not replayed.
    const value = Number.isInteger(hints.date_offset_days)
      ? dateFromOffset(hints.date_offset_days)
      : typedText(step.value, inputs);
    const parsed = parseDateInput(value, hints.display_format);
    const isCustomPicker = asObject(step.handler_hints).control_kind === "date_picker";
    // A plain text field the user typed a date into during recording (compiler/date_picker.py::
    // convert_typed_date_steps): fill the app's own recorded format, no calendar to fall back to.
    const isTextField = hints.kind === "text_field";

    // The step learned this application's date format at compile time, so a value that can't be
    // read as a date is the caller's mistake — say so instead of typing garbage into the field.
    if (!parsed && hints.display_format) {
      throw Object.assign(
        new Error(`${JSON.stringify(value)} is not a valid date; send one like 2026-09-25`),
        { badInput: true },
      );
    }

    // Unparseable value: native <input type=month|week|time> never produces a full ISO
    // date/datetime (bridge.js records their raw "2026-09"/"2026-W38"/"14:30" as-is), so
    // date_picker.js correctly refuses to parse them. Original unconditional fill/click, exactly
    // as before this feature existed — nothing below this branch ever applied to these types.
    if (!parsed) {
      await runLocatorStep(page, step, inputs, async locator => {
        try {
          await locator.fill(value, { timeout: ACTION_TIMEOUT_MS });
        } catch (_) {
          await locator.click({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
        }
      });
      return;
    }

    // Typed-first: covers native <input type=date|datetime-local> unconditionally (their fill
    // format IS the ISO value, and handler_hints.date_picker.display_format is always empty for
    // them) and most custom widgets outright, since many accept direct typed input even when the
    // recording drove the grid to produce it.
    const displayValue = formatForDisplay(parsed, hints.display_format || "") || _isoFor(parsed);
    let typedOk = false;
    // A month-name box ("Dec 23, 2026", "Tue, Jan 19") on a popup calendar: typed, left with Tab, and it must then
    // read exactly that (BUILD-132). Once typed there is no calendar fallback.
    const format = hints.display_format || "";
    const namedMonth = isCustomPicker && parsed.hour == null && hints.strategy !== "grid_only" && format.includes("MMM");
    let typed = false;
    let kept = "";
    let tooFar = false;
    // The box, or while its popup is still open the popup's own copy of it: some sites fill the box only on "Done" (MD-29).
    const readKept = async (locator) => {
      try { kept = await locator.inputValue({ timeout: SECONDARY_ACTION_TIMEOUT_MS }); } catch (_) { /* unreadable: not kept */ }
      if (kept.trim() === displayValue) return;
      const copy = await evalOn(locator, pageScripts.popupCopyValue).catch(() => null);
      if (typeof copy === "string" && copy.trim() === displayValue) kept = copy;
    };
    const notKept = () => markMayHaveActed(new Error(`date_pick: the date box did not keep "${displayValue}" (it shows "${kept}")`));
    // grid_only (an inline always-visible calendar, no anchored field — see date_picker.py) has
    // nothing to type into at all: the step's own compiled target is the day cell itself, so a
    // typed attempt would only burn the full action timeout on a guaranteed-to-fail fill().
    // Same when the app's own date format was never learned: typing ISO text into a box that expects another
    // format lands on the wrong date, so drive the calendar instead.
    if (!(isCustomPicker && (hints.strategy === "grid_only" || !hints.display_format))) {
      try {
        await runLocatorStep(page, step, inputs, async locator => {
          if (namedMonth) {
            if (typed) return; // the wait loop around this never types a second time
            // Real keystrokes, not fill(): some boxes move focus into a second input inside the popup as they open.
            // A read-only box, or a target that is not a text box, throws here and keeps the calendar fallback.
            if (!(await locator.isEditable({ timeout: ACTION_TIMEOUT_MS })) || (await evalOn(locator, pageScripts.isTextBox)) !== true) {
              throw new Error("date box cannot be typed into");
            }
            // With no year in the box the read-back cannot show which year the site picked: only the coming 11 months are safe.
            const iso = _isoFor(parsed);
            if (!format.includes("Y") && (iso < dateFromOffset(0) || iso > dateFromOffset(334))) {
              tooFar = true;
              return;
            }
            await locator.click({ timeout: ACTION_TIMEOUT_MS });
            await page.waitForTimeout(300); // the popup may take the focus a moment later
            // Not in a text box: the keys would be the page's own shortcuts. Leave it to the calendar.
            if ((await evalOn(locator, pageScripts.isTextBox, true)) !== true) return;
            typed = true;
            await evalOn(locator, pageScripts.markDateSource, true);
            await page.keyboard.press("ControlOrMeta+a");
            await page.keyboard.type(displayValue);
            await page.keyboard.press("Tab");
            await page.waitForTimeout(500); // a box that refuses a date puts the old one back on blur, sometimes late
            await readKept(locator);
            typedOk = kept.trim() === displayValue;
            return;
          }
          await locator.fill(displayValue, { timeout: ACTION_TIMEOUT_MS });
          // Enter is skipped for a custom picker: focusing the field to fill() it can open a
          // popup calendar as a side effect (e.g. jQuery UI's showOn:'focus'), and Enter on an
          // OPEN popup calendar finalizes/closes it right there — confirmed live against
          // jqueryui.com's own datepicker demo, where that close (and the grid fallback's
          // immediate re-open right after) races the widget's own fade animation queue and can
          // leave the calendar getting yanked shut mid-click several actions later, well past
          // this step. A native input has no popup to corrupt, so it keeps pressing Enter for
          // widgets that need it to commit.
          if (!isCustomPicker && !isTextField) {
            try { await locator.press("Enter", { timeout: SECONDARY_ACTION_TIMEOUT_MS }); } catch (_) { /* not every widget commits on Enter */ }
          }
          let actual = "";
          try { actual = await locator.inputValue({ timeout: SECONDARY_ACTION_TIMEOUT_MS }); } catch (_) { /* not every widget is a real <input> */ }
          typedOk = _dateValueMatches(actual, parsed, hints.display_format, { trustIsoEquality: !isCustomPicker && !isTextField });
        });
      } catch (err) {
        if (!isCustomPicker) throw err; // no grid fallback exists for a native input
        typedOk = false;
      }
    }

    if (tooFar) {
      throw Object.assign(
        new Error(`This date box shows no year, so it can only take a date from today to 11 months ahead, not ${_isoFor(parsed)}.`),
        { badInput: true },
      );
    }

    if (typedOk) {
      // The box holds the asked date, read back: that is the proof. Nothing else on the page may change, and a
      // scheduled run used to stop as "couldn't confirm" for it (T-BUG-08).
      if (ctx) ctx.heldValue = true;
      return;
    }
    if (typed) throw notKept();
    if (!isCustomPicker) {
      // Native <input type=date|datetime-local>: fill() didn't throw, but the readback doesn't
      // match what was typed — used to return here as a silent success. There is no grid
      // fallback for a native input, and no compile-time value_equals assertion behind this
      // either (date_pick.py never emits one for the typed-first/native path) — this readback
      // check IS the post-condition, so it must actually fail the step.
      throw markMayHaveActed(new Error(`date_pick: field value after fill does not match "${displayValue}"`));
    }

    // Grid fallback: only for a compiled custom-calendar step whose typed attempt didn't stick —
    // drives the widget open->nav->day-cell (+time) instead of guessing.
    await _runDatePickerGrid(page, step, inputs, parsed, hints);
    // A day number is not a date: a month-name box must also read the asked date after a calendar pick (BUILD-132).
    if (namedMonth) {
      await page.waitForTimeout(500);
      kept = "";
      try {
        await runLocatorStep(page, step, inputs, async locator => {
          await readKept(locator);
        });
      } catch (_) { /* unreadable: not kept */ }
      if (kept.trim() !== displayValue) throw notKept();
      if (ctx) ctx.heldValue = true;
    }
  },

  drag_drop: async (page, step, inputs) => {
    const { srcSelector, dstSelector } = parseDragSelectors(step, inputs);
    // A drag with only one end used to do nothing and still report "Done". It cannot be run, so say so: a person
    // fixes it in Human Edit, and recovery must not retry something that was never a complete step.
    if (!srcSelector || !dstSelector) {
      throw Object.assign(
        new Error(`This drag has no ${srcSelector ? "drop target" : "item to pick up"}, so nothing was moved. Edit the step to set both ends.`),
        { badInput: true },
      );
    }
    await withLocatorPair(page, step, inputs, srcSelector, dstSelector, 0, (srcLoc, dstLoc) => {
      return srcLoc.first().dragTo(dstLoc.first(), { timeout: ACTION_TIMEOUT_MS });
    });
  },

  keyboard_shortcut: async (page, step, inputs, ctx) => {
    const keyStr = parseKeyboardShortcut(interpolate(step.value || "", inputs));
    // Dispatches straight at the page, bypassing withLocator's seam — so it carries its own
    // EXEC-24 mark. A keystroke that may have landed (Ctrl+S, Enter on a form) must not be
    // blindly re-sent by the recovery cascade.
    // A paste key is never replayed: it would put whatever the person last copied into the website (T-BUG-17). New
    // builds drop it (step_anchors._paste_shortcut); this covers packages built before and a hand-added step.
    if (keyStr && /^(?:(?:Control|Meta)\+(?:Shift\+)?V|Shift\+Insert)$/i.test(keyStr)) {
      throw clipboardError("a paste is never replayed, so what you copied is not used (open the step in Human Edit and type the words instead)");
    }
    // Enter that picked an offered option after typing (EZ-29): sent before the list loads it picks nothing and still
    // "passes", so the run clicks the one option holding the typed words instead (it waits for it), the same pick as a
    // recorded click. A box left empty picks nothing.
    const hints = asObject(step.handler_hints);
    const after = hints.suggestion_after_typed === true;
    if ((hints.suggestion_input || hints.suggestion_text || after) && keyStr === "Enter") {
      if (suggestionWords(step, inputs)) await pickSuggestion(page, step, inputs, hints.suggestion_input);
      // The words to pick could not be found: never a bare Enter and never a silent pass (EZ-74).
      else if (after) throw Object.assign(new Error("The words to pick from the list could not be found, so nothing was picked. Build the workflow again."), { badInput: true });
      // A box left empty picks nothing (EZ-29), but the run says which box, so a ticket made without its label is traced to it (EZ-74b).
      else noteRun(ctx, `The "${hints.suggestion_input || "typing"}" box was empty, so nothing was picked from the list.`);
      return;
    }
    if (keyStr) {
      try {
        await page.keyboard.press(keyStr, { delay: 50 });
      } catch (err) {
        throw markMayHaveActed(err);
      }
    }
  },

  // check/assert compile to the identical {kind, pattern|url|selector|text} shape via
  // _saved_check_like_step (skill_package_builder_saved_skill.py) — "check" and "assert" are two
  // step types only for the editor's own UI wording; the runtime evaluates them the same way.
  // An unrecognized kind is a compiler/runtime version mismatch, never a silent pass.
  check: (page, step, inputs) => _evaluateCheckLikeStep(page, step, inputs),
  assert: (page, step, inputs) => _evaluateCheckLikeStep(page, step, inputs),

  screenshot: async (page) => {
    await capture(page, { type: "png", timeout: SECONDARY_ACTION_TIMEOUT_MS });
  },

  upload: async (page, step, inputs, ctx) => {
    const rawValue = String(step.value || "");
    const resolved = interpolate(rawValue, inputs);
    // Only the compiler-controlled downloaded_files_dir placeholder qualifies for cleanup — a
    // hand-authored {{file_path}} that happens to point at a real directory must never have its
    // files deleted out from under the user. Moved up (was computed just before runLocatorStep
    // below) so the BUILD-31 guard right after can use it too.
    const isSharedDownloadsDir = resolved === inputs.downloaded_files_dir;
    // A bare {{downloaded_file...}}-style placeholder that resolved to "" isn't a missing
    // declared input — filter_runtime_only_inputs (compiler) deliberately never declares these,
    // so telling the user to "supply" one is a dead end. It means the recorded download for this
    // step didn't produce a file during this run (timed out, or the download never fired).
    if (!resolved.trim() && DOWNLOAD_ONLY_PLACEHOLDER_RE.test(rawValue.trim())) {
      throw new Error(
        "upload step has no file path — the recorded download for this step didn't produce a " +
        "file during this run (it may have timed out or never started)",
      );
    }
    // BUILD-31: unlike the single-file downloaded_file* placeholders (bound by the
    // download_observed handler only once a real file exists, and throwing badInput otherwise),
    // server.js sets inputs.downloaded_files_dir unconditionally at run start — it is never the
    // empty string, so the guard above can never fire for it, even when zero files were ever
    // downloaded and the directory doesn't exist. Check for that directly: a run-per-run check,
    // not a bind-time one, since the same placeholder may be read by several upload steps at
    // different points in the run, some before and some after a download actually lands.
    if (isSharedDownloadsDir) {
      let hasFiles = false;
      try {
        // Mirrors uploads.js::resolveUploadPaths's own directory-expansion filter — same
        // withFileTypes: true idiom, no second statSync round-trip per entry.
        hasFiles = fs.readdirSync(resolved, { withFileTypes: true }).some(entry => entry.isFile());
      } catch (_) { hasFiles = false; } // directory doesn't exist — same as "no files"
      if (!hasFiles) {
        throw Object.assign(new Error(
          "upload step has no file path — the recorded download for this step didn't produce a " +
          "file during this run (it may have timed out or never started)",
        ), { badInput: true });
      }
    }
    const filePaths = resolveUploadPaths(resolved);

    await runLocatorStep(page, step, inputs, async locator => {
      // Whether this control takes one file or many is a property of the live page, not of
      // what happened to be picked while recording — so ask the element, which stays correct
      // for packs compiled before this existed and for a site that changes the control later.
      // Only worth a round-trip when more than one file is actually on the table.
      if (filePaths.length > 1) {
        // Unknown (detached, cross-origin, evaluate blocked) stays permissive: let
        // setInputFiles have its say rather than blocking an upload on a failed probe.
        const _acceptsResult = await evalOn(locator, pageScripts.acceptsMultiple).catch(() => true);
        const acceptsMultiple = _acceptsResult === EVAL_TIMED_OUT ? true : _acceptsResult;
        if (!acceptsMultiple) {
          throw Object.assign(new Error(
            `this upload control accepts only one file, but ${filePaths.length} files were given ` +
            `— pass a single file path instead of a folder`,
          ), { badInput: true });
        }
      }
      await locator.setInputFiles(filePaths, { timeout: ACTION_TIMEOUT_MS });
      // The witness for "the files were chosen": the box itself, read back, never "the step ran". Unreadable is "can't
      // tell". A page that sends the files the moment they are picked often empties its box at once, so only a pick
      // the page keeps for a later press (effect kind choose_files) fails on a box that holds other files or none.
      const held = await evalOn(locator, pageScripts.chosenFileNames).catch(() => EVAL_TIMED_OUT);
      const wanted = filePaths.map((f) => path.basename(f)).sort();
      const same = Array.isArray(held) && held.length === wanted.length && [...held].sort().every((n, k) => n === wanted[k]);
      const keeps = asObject(asObject(step.validation).effect).kind === "choose_files";
      if (keeps && Array.isArray(held) && !same) {
        throw new Error(`the file box did not take the chosen files (it holds ${held.length} of ${wanted.length})`);
      }
      if (ctx) ctx.filesChosen = { answer: same ? "yes" : "cant_tell" };
    });

    // setInputFiles above only confirms the file was attached, not that any upload to a server
    // finished. run.js's completion gate (completion.js) waits for that after this step.

    // EXEC-19: the compiler already guarantees a downloaded file is bound to at most one upload
    // step (FIFO consumption in upload_binding.py), but nothing removed the file from the shared
    // per-run download folder — so a later bulk upload's own downloaded_files_dir scan could
    // still pick up an earlier upload's already-consumed files. Delete them now that they're
    // genuinely uploaded, matching the rule the compiler already enforces logically. Best-effort:
    // a failed delete must not fail an upload that already succeeded.
    if (isSharedDownloadsDir) {
      for (const filePath of filePaths) {
        try { fs.unlinkSync(filePath); } catch (_) { /* best-effort cleanup */ }
      }
    }
  },

  // Optional interstitial handling (cookie/consent banners, session-expired screens, optional
  // MFA, A/B variants) — see Key Invariants: branch bodies are best-effort and never enter the
  // Tier 1-4 recovery cascade, since neither this handler nor runBranchBody ever throws.
  if_present: async (page, step, inputs, ctx) => {
    const timeout = Number(step.timeout_ms) || 1500;
    if (await probePresent(page, step, inputs, timeout)) {
      await runBranchBody(page, step.steps, inputs, ctx);
    }
  },

  try_dismiss: async (page, step, inputs, ctx) => {
    const timeout = Number(step.timeout_ms) || 800;
    const candidates = unique([...asArray(step.candidates), baseSelector(step, inputs)]);
    let showed = false;
    for (const selector of candidates) {
      if (!selector) continue;
      try {
        // Looked for where it was recorded: a banner's close button is often inside the banner's own frame.
        const probeSpec = { selector, identity_bundle: { frame_chain: asObject(step.identity_bundle).frame_chain } };
        if (!(await probePresent(page, probeSpec, inputs, timeout))) continue;
        showed = true;
        const locator = (await locatorCandidates(page, probeSpec, inputs, selector))[0];
        if (!locator) continue;
        const other = await otherPopup(locator.first(), String(step.popup || ""));
        if (other && ctx) ctx.otherPopup = other;
        if (other || await onlyPersonAnswers(locator.first())) { showed = false; if (ctx) ctx.leftOpen = true; continue; }
        await locator.first().click({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
        return;
      } catch (_) {
        // best-effort — try the next candidate
      }
    }
    if (ctx && !showed) ctx.nothingToClose = true; // it did not show up: the step has no result to prove (run.js, PG-24)
  },

  wait_for_one_of: async (page, step, inputs, ctx) => {
    const timeout = Number(step.timeout_ms) || 5000;
    const options = asArray(step.options);
    let matched = null;
    const found = await pollPositive(async () => {
      for (const option of options) {
        if (option && (await probePresent(page, option, inputs, 0))) {
          matched = option;
          return true;
        }
      }
      return false;
    }, timeout);
    if (found && matched) {
      await runBranchBody(page, matched.steps, inputs, ctx);
      return;
    }
    if (step.required) {
      throw new Error("wait_for_one_of: none of the candidate selectors appeared before timeout");
    }
  },

  // Waits for something that happens on its own: an element shows or goes, text appears, the address
  // gains a fragment, the page finishes loading. Event waits only -- one MCP call is cut off at about
  // 210 s (server.js EXECUTION_DEADLINE_MS), so a single wait never runs longer than 120 s, and a clock
  // time or an hours-long wait is not this step's job. A timeout is a plain, non-retryable failure
  // (re-finding an element cannot make a thing happen) unless the author chose `on_timeout: "continue"`.
  wait_until: async (page, step, inputs) => {
    const until = asObject(step.until);
    const kind = String(until.kind || "");
    const timeout = Math.min(Math.max(Number(step.timeout_ms) || WAIT_UNTIL_DEFAULT_MS, 1000), WAIT_UNTIL_MAX_MS);
    const bad = (why) => Object.assign(new Error(`wait_until: ${why}`), { badInput: true });
    const read = (key) => String(interpolate(String(until[key] ?? ""), inputs)).trim();
    let run;
    let what;
    if (kind === "element_visible" || kind === "element_hidden") {
      const selector = read("selector");
      if (!selector) throw bad("no element was given to wait for");
      what = kind === "element_visible" ? `${selector} to show` : `${selector} to go away`;
      run = () => page.waitForSelector(selector, { state: kind === "element_visible" ? "visible" : "hidden", timeout });
    } else if (kind === "text_visible") {
      const text = read("text");
      if (!text) throw bad("no text was given to wait for");
      what = `the text "${text}" to show`;
      run = () => page.getByText(text).first().waitFor({ state: "visible", timeout });
    } else if (kind === "url_contains") {
      const fragment = read("url");
      if (!fragment) throw bad("no address fragment was given to wait for");
      what = `the address to contain "${fragment}"`;
      run = () => page.waitForURL((u) => String(u.href || u).includes(fragment), { timeout });
    } else if (kind === "load_state") {
      const state = read("state");
      if (!["load", "domcontentloaded", "networkidle"].includes(state)) throw bad(`"${state}" is not a page load state`);
      what = `the page to reach "${state}"`;
      run = () => page.waitForLoadState(state, { timeout });
    } else {
      throw bad(`"${kind}" is not something this step can wait for`);
    }
    try {
      await run();
    } catch (err) {
      if (!err || err.name !== "TimeoutError") throw err;
      if (step.on_timeout === "continue") return;
      throw bad(`waited ${Math.round(timeout / 1000)}s for ${what}, but it did not happen`);
    }
  },

  // The browser's clipboard, for a site that needs a real paste. The browser clipboard IS the computer's
  // clipboard: what clipboard_write puts there stays until something replaces it, and clipboard_read can
  // see anything the person copied. So a read binds ONLY into this run's inputs (never an event, a
  // failure report or the run's outputs -- see run.js declaredOutputNames), and no error message here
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
};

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

for (const type of NOOP_STEP_TYPES) {
  HANDLERS[type] = async () => {};
}

// The `page` handed to these handlers is already the resolved target tab (resolveStepPage ran
// before executeStep for this step like every other) — there is nothing left to do here.
HANDLERS["tab_open"] = async () => {};
HANDLERS["tab_switch"] = async () => {};
HANDLERS["popup"] = async () => {};

/** The first 512 bytes of a saved file as lower-case text, BOM and leading space removed; "" when it cannot be read. */
function fileHead(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(512);
    return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, 512, 0)).replace(/^\uFEFF/, "").trimStart().toLowerCase();
  } catch (_) {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The recording saw the click open this file in a tab, not download it (session.py::_save_opened_files_sync).
function openedInTab(step) {
  try { return JSON.parse(step.value).opened_in_tab === true; } catch (_) { return false; }
}

// Files already saved from a tab, by the answer that brought them: a tab still showing the last row's file is waited on.
const TAKEN = new WeakSet();

// Save the file `page` shows from what the browser already received. The reply is saveOpenFile's.
async function takeOpenFile(page) {
  const answer = shownAnswer(page);
  if (TAKEN.has(answer || page)) return "blank";
  const ask = { url: page.url(), get: !!answer && answer.request().method() === "GET", headers: answer ? answer.headers() : {} };
  const save = (more) => evalOn(page, pageScripts.saveOpenFile, { ...ask, ...more }, DOWNLOAD_WAIT_TIMEOUT_MS);
  let shown = await save({});
  if (shown === "unreadable" && answer) {
    const body = await answer.body().catch(() => null);
    if (body) shown = await save({ body: body.toString("base64") });
  }
  if (shown === EVAL_TIMED_OUT) shown = "saving"; // it may have saved: asking twice could save the file twice
  if (shown === "saving") TAKEN.add(answer || page);
  return shown;
}

HANDLERS["download_observed"] = async (page, step, inputs, ctx) => {
  const queue = ctx && ctx.downloadQueue;
  // Used to silently `return` on every one of these three paths — this step "succeeded" having
  // downloaded nothing, and nothing downstream ever checked. Inside a for_each loop that meant
  // every iteration could report success while quietly downloading some, one, or zero of the
  // files the customer asked for; the final bulk upload only failed if the shared downloads
  // folder ended up COMPLETELY empty, so even a partial miss uploaded happily. `badInput: true`
  // is the same short-circuit for_each's own max_iterations check uses (run.js) — it routes
  // straight to stepFailure, skipping the Tier 1-4 recovery cascade entirely, because no amount
  // of re-finding a selector can produce a download that never fired; there is no selector here
  // to re-find (download_observed compiles with recovery.max_attempts=0, same as every other
  // marker action — action_policy.py's NO_RECOVERY_ACTION_TYPES).
  const noDownload = (why) => {
    throw Object.assign(
      new Error(`Expected a file download at this step, but ${why}.`),
      { badInput: true, fileNotDownloaded: true },
    );
  };
  if (!queue) noDownload("no download tracking was set up for this run");
  const waitSecs = `${Math.round(DOWNLOAD_WAIT_TIMEOUT_MS / 1000)} seconds`;
  // server.js's `page.on("download", ...)` listener only pushes onto this queue once Playwright's
  // download event actually fires — which can trail the triggering click by real wall-clock time
  // (server round-trip, header negotiation). Checking the queue once and bailing when it's still
  // empty raced that arrival far too often: this step would silently skip binding
  // downloaded_file*, and a later upload step would fail with a "no file path" error that looked
  // like a missing input rather than a download that just hadn't started yet. Wait for an entry
  // to arrive, bounded by the same budget used below for the download itself to finish.
  if (!queue.length && openedInTab(step)) {
    // Nothing downloads by itself: the tab shows the file, so it is saved from there. A site that sends it as a
    // download this time fills the queue instead. A web page may be a "preparing your report" one: it gets the same time.
    let shown = "blank";
    await pollPositive(async () => {
      if (queue.length) return true;
      shown = await takeOpenFile(page);
      return shown === "saving" || shown === "unreadable";
    }, DOWNLOAD_WAIT_TIMEOUT_MS);
    if (!queue.length && shown === "page") noDownload("the website showed a web page instead of the file (it may say the sign-in ran out)");
    if (!queue.length && (shown === "unreadable" || shown === "reading")) noDownload("the website only showed it in a tab, and no exact copy could be saved from there");
    if (!queue.length && shown === "blank") noDownload(`it did not open within ${waitSecs}`);
  }
  if (!queue.length) {
    await pollPositive(() => queue.length > 0, DOWNLOAD_WAIT_TIMEOUT_MS);
  }
  if (!queue.length) {
    noDownload(`none arrived within ${waitSecs} — the click before this step may not have triggered one`);
  }
  const pending = queue.shift();
  const entry = await Promise.race([
    pending,
    new Promise(resolve => setTimeout(resolve, DOWNLOAD_WAIT_TIMEOUT_MS)),
  ]);
  // entry is {error} when server.js's save itself failed (cancelled, interrupted, empty file...),
  // or undefined when the race above timed out before `pending` resolved — either way no real file
  // exists to bind, and the reason is worth telling the person rather than a generic timeout.
  if (entry && entry.error) {
    const kind = /^(cancelled|interrupted|empty|timeout)\b/.exec(entry.error);
    noDownload(
      kind && kind[1] === "cancelled" ? "the download was cancelled"
        : kind && kind[1] === "interrupted" ? "the download was interrupted before it finished"
          : kind && kind[1] === "empty" ? "the downloaded file was empty or incomplete"
            : kind && kind[1] === "timeout" ? `it did not finish downloading within ${waitSecs}`
              : `the download failed (${entry.error})`,
    );
  }
  if (!entry || !entry.path) {
    noDownload(`it did not finish downloading within ${waitSecs}`);
  }
  if (!/\.html?$/i.test(entry.path) && /^<(!doctype html|html)/.test(fileHead(entry.path))) {
    noDownload("the website sent a web page instead of the file (it may say the sign-in ran out)");
  }
  // Bind the saved path into `inputs` so a later `upload` step in this same run can reference
  // it — `downloaded_file` always holds the latest download, `downloaded_file_N` (1-indexed,
  // in download order) disambiguates when several downloads happen in one run. See
  // conxa_compile/compiler/upload_binding.py's _BindingState for how the compiler decides which
  // one an upload step's value points at (EXEC-10/W-2 — previously a compiled skill had no way
  // to hand a file from one tab to another without an LLM round-trip per file).
  inputs.downloaded_file = entry.path;
  const n = (inputs.__downloadCount = (inputs.__downloadCount || 0) + 1);
  inputs[`downloaded_file_${n}`] = entry.path;
  // A zip is always extracted at download time (server.js) — bind its sibling extraction
  // folder too, so an upload step the compiler matched against specific files inside that
  // zip (upload_binding.py's _BindingState) has somewhere to resolve `{{downloaded_file_dir}}`
  // / `{{downloaded_file_N_dir}}` against. Absent entirely for a non-zip download.
  if (entry.extractedDir) {
    inputs.downloaded_file_dir = entry.extractedDir;
    inputs[`downloaded_file_${n}_dir`] = entry.extractedDir;
  }
};

// Recorded as { type: "alert"|"confirm"|"prompt", message, value } — the recorder holds the
// native dialog open instead of auto-accepting it, asks the Studio to show it to the human in
// a modal, and records their real choice (accept/dismiss) and, for a prompt, their typed answer
// as `value` (see session.py::_on_dialog + _drain_js_dialog_sync). server.js's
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

// Shared by the dialog_accept/dialog_dismiss handlers below AND run.js's pre-arm (EXEC-29) —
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

// Step types run.js's executeOneStep intercepts BEFORE ever reaching this dispatcher: agent_span
// and handover are planned pauses with no selector or handler at all, for_each is a loop
// primitive whose body steps re-enter executeOneStep directly. In normal operation `step.type`
// is never one of these by the time executeStep runs — this set only matters if something calls
// executeStep directly, bypassing run.js (a test harness, say), where the correct behavior is
// still "do nothing" rather than the throw below.
const PRE_DISPATCH_STEP_TYPES = new Set(["handover", "agent_span", "for_each", "for_each_rows", "outcome_fork", "call_workflow"]);

// What an extract step reads. `source`: text (visible text, the default), value (an input's value) or
// attribute (named by `attribute`). `pattern`, if given, keeps the first capture group (or the whole
// match) of the first match; no match is a clear, non-retryable failure rather than an empty output,
// because an agent acting on "" would be acting on nothing.

// A whole table or list (spec.shape "rows"): an array of { column: text } objects, at most spec.max_rows of them.
// No rows at all is the same clear failure as an empty value, never an empty output.
async function readExtractRows(loc, spec) {
  const max = Math.min(Math.max(parseInt(spec.max_rows, 10) || 50, 1), 500);
  const base = spec.below_heading === true ? { max, after: true } : spec.whole_list === true ? { max, container: true } : max;
  const buttons = Array.isArray(spec.button_classes) ? spec.button_classes.filter((t) => typeof t === "string" && t).slice(0, 4) : [];
  const arg = buttons.length ? { ...(typeof base === "object" ? base : { max: base }), buttons } : base;
  const got = await evalOn(loc, pageScripts.readRows, arg, SECONDARY_ACTION_TIMEOUT_MS);
  if (got === EVAL_TIMED_OUT || !got || !Array.isArray(got.rows) || !got.rows.length) {
    throw Object.assign(new Error("The table or list was found but it holds no rows to extract."), { badInput: true, emptyValue: true });
  }
  const width = Math.max(...got.rows.map((r) => r.length));
  const names = Array.from({ length: width }, (_, i) => (got.header && got.header[i]) || (width === 1 ? "Item" : `Column ${i + 1}`));
  return got.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] === undefined ? "" : r[i]])));
}

async function readRowCell(page, step, inputs, column) {
  const roots = await entityRoots([page], step, inputs);
  if (roots.length !== 1) {
    const wanted = interpolate(String(asObject(step.entity_binding).identifier), inputs).trim();
    throw Object.assign(new Error(roots.several
      ? `More than one row shows "${wanted}", so it is not clear which one to read.`
      : `No row shows "${wanted}" on the page.`), { badInput: true, emptyValue: !roots.several });
  }
  if (roots[0].stillThere && !(await roots[0].stillThere())) {
    throw Object.assign(new Error("The row changed before it could be read"), { resolveMiss: true });
  }
  const got = await evalOn(roots[0], pageScripts.cellByColumn, column, SECONDARY_ACTION_TIMEOUT_MS);
  if (got === EVAL_TIMED_OUT || got == null || got === "") {
    throw Object.assign(new Error(`The row was found but its "${column}" cell is missing or empty.`), { badInput: true, emptyValue: true });
  }
  return got;
}

const readExtract = (loc, spec, inputs) => (spec.shape === "rows" ? readExtractRows(loc, spec) : readExtractValue(loc, spec, inputs));

async function readExtractValue(loc, spec, inputs = {}) {
  const source = String(spec.source || "text").toLowerCase();
  let raw;
  if (source === "value") raw = await loc.inputValue({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
  else if (source === "attribute") raw = await loc.getAttribute(String(spec.attribute || ""), { timeout: SECONDARY_ACTION_TIMEOUT_MS });
  else raw = await loc.innerText({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
  let value = raw == null ? "" : String(raw).replace(/\s+/g, " ").trim();
  if (spec.pattern) {
    let re;
    try { re = new RegExp(interpolate(String(spec.pattern), inputs)); }
    catch (_) { throw Object.assign(new Error(`The extract pattern is not a valid expression: ${spec.pattern}`), { badInput: true }); }
    const m = re.exec(value);
    if (!m) throw Object.assign(new Error(`The value found ("${value.slice(0, 60)}") does not match the expected pattern ${spec.pattern}.`), { badInput: true });
    value = m[1] !== undefined ? m[1] : m[0];
  }
  if (value === "") throw Object.assign(new Error("The element was found but it holds no value to extract."), { badInput: true, emptyValue: true });
  // The recording read a number here; words instead mean this is not the same line (BUG-014).
  if (spec.expect === "number" && !looksNumeric(value)) {
    throw Object.assign(new Error(`The value found ("${value.slice(0, 60)}") is not a number, as it was when recorded.`), { badInput: true });
  }
  return value;
}

async function executeStep(page, step, inputs, ctx = {}) {
  const handler = HANDLERS[step.type];
  if (handler) {
    try { await handler(page, step, inputs, ctx); } catch (err) {
      // A recorded choice that is gone from the page is said as that, not as a slow page (T-BUG-15). Only when the
      // wait ran out and the page shows those words nowhere; it may not have acted, so nothing else changes.
      const label = step._picked_label;
      if (label && /Timeout \d+ms exceeded/i.test(String(err && err.message))
        && (await countOn(page.getByText(label, { exact: true })).catch(() => 1)) === 0) {
        throw Object.assign(new Error(`"${label}" is not one of: the choices on the page now`), { badInput: true });
      }
      throw err;
    }
    return;
  }
  if (PRE_DISPATCH_STEP_TYPES.has(step.type)) return;
  // An unrecognized step type used to be silently skipped and reported as a successful step —
  // harmless for a step that's genuinely decorative, but a safety gate (e.g. `handover`)
  // replayed by a runtime older than the pack that authored it would vanish the same way,
  // letting whatever came after it (often the destructive step the gate exists to guard) run
  // unguarded. Fail loud instead.
  throw Object.assign(
    new Error(`Unrecognized step type "${step.type}" — this runtime does not know how to execute it. Update the Conxa runtime.`),
    { unrecognizedStepType: step.type }
  );
}

// Recovery embedding

function enrichStepsWithRecovery(steps, recovery) {
  if (!Array.isArray(steps)) return steps;

  const recSteps = asArray(recovery && recovery.steps);
  return steps.map((step, idx) => {
    const rec = recSteps.find(item => Number(item && item.step_id) === idx + 1);
    if (!rec) return step;

    const selectorContext = asObject(rec.selector_context);
    // `fallback.text_variants` and `selector_context.alternatives` are no longer emitted by the
    // builder (2026-09) and the `fallback_selectors` this used to synthesize from them had no
    // reader left once the fallback-selector walk was deleted from the cascade. `alternatives` is
    // still spread here rather than dropped, because a pack built before that change still
    // carries it and `candidates` IS live — `try_dismiss` steps read it (handlers.js above).
    const recCandidates = unique([
      selectorContext.primary,
      ...asArray(selectorContext.alternatives),
    ]);

    return {
      ...step,
      candidates: unique([...asArray(step.candidates), ...recCandidates]),
      anchors: asArray(rec.anchors).filter(anchor => anchor && typeof anchor.text === "string" && anchor.text.trim()),
      _intent: rec.intent || "",
      _visual_ref: rec.visual_ref || "",
      // Where this element sat on the page at recording time. The agent tier gets a ranked list
      // of what is on the page NOW; this is the only thing in the payload that says what changed.
      _recorded_context: asObject(rec.recorded_context),
      // Prose description written by the vision LLM at compile time (looked at 5 time-offset
      // frames around the action) — a plain-English caption alongside the short anchor phrases.
      _anchor_sentence: rec.anchor_sentence || "",
      // What the video model saw around this step, in words (replaces the recording-time
      // screenshot): { visible_target, screen_before, screen_after, purpose }. Read by
      // failure_response.js's videoContextBlock; empty on a pack that predates it.
      _video_context: asObject(rec.video_context),
      // BUILD-25 stage e: which part of the journey this step belongs to
      // (login/navigate/act/verify/cleanup), written by the compiler's
      // second-opinion pass. "" on any step the pass never ran on or didn't
      // label. Read by failure_response.js's phaseHintBlock.
      _phase: rec.phase || "",
    };
  });
}

// Agent-recovery overrides (Tier 3/4 closing edge)
//
// When the in-process cascade (T1/T2) is exhausted the runtime hands a structured recovery
// request to the MCP agent, which identifies the correct element and resumes with a corrected
// selector for the failing step. `step_overrides` is a map keyed by the 0-based step index
// (the same value passed as `resume_from`) → { candidate_index } or { selector }. We inject
// the chosen selector via the existing `_explicit_selector` channel so it flows through the
// normal string-mode path in withLocator — frame_chain, gating, and pacing are all preserved.
// This is the closing edge of the four-tier cascade: without it, T3/T4 can describe the fix
// but never apply it.
//
// `candidate_index` (Tier 3 reflection contract — browser-use-style nomination): the agent
// picks an entry from the ranked digest; `opts.resolveCandidateIndex(stepIdx, candIdx)` maps
// it to the derived selector captured when that digest was built. The mapping is looked up,
// never trusted blindly — the derived selector still goes through validateOverrideSelector's
// uniqueness-margin gate on resume, exactly like an explicit one.
const AGENT_VERDICT_KINDS = ["fault", "decision", "drift"];

function applyStepOverrides(steps, overrides, opts = {}) {
  if (!Array.isArray(steps) || !overrides || typeof overrides !== "object") return steps;
  const out = steps.slice();
  for (const [rawKey, rawVal] of Object.entries(overrides)) {
    const idx = Number(rawKey);
    if (!Number.isInteger(idx) || idx < 0 || idx >= out.length) continue;

    let selector = null;
    let patch = null;
    if (typeof rawVal === "string") {
      selector = rawVal;
    } else if (rawVal && typeof rawVal === "object") {
      if (typeof rawVal.selector === "string" && rawVal.selector.trim()) {
        selector = rawVal.selector;
      } else if (Number.isInteger(rawVal.candidate_index) && typeof opts.resolveCandidateIndex === "function") {
        selector = opts.resolveCandidateIndex(idx, rawVal.candidate_index);
      }

      // EXEC-49 P5 (G8): the agent's reading of what is wrong. Caution-only: it can end the run with
      // the agent's reason, it can never make the step do anything it would not otherwise do.
      const verdict = rawVal.verdict;
      if (verdict && typeof verdict === "object" && AGENT_VERDICT_KINDS.includes(verdict.kind)) {
        patch = { ...(patch || {}), _agent_verdict: { kind: verdict.kind, why: String(verdict.why || "").replace(/\s+/g, " ").trim().slice(0, 200) } };
      }

    }

    if (typeof selector === "string" && selector.trim()) {
      patch = { ...(patch || {}), _explicit_selector: selector.trim() };
    }
    if (!patch) continue;
    out[idx] = { ...out[idx], ...patch, _agent_override: true };
  }
  return out;
}

module.exports = {
  restoreClipboard,
  openedInTab,
  readExtractRows,
  NOOP_STEP_TYPES,
  PRE_DISPATCH_STEP_TYPES,
  probePresent,
  resolvableBranchStep,
  runBranchBody,
  HANDLERS,
  executeStep,
  clickWithWitness,
  enrichStepsWithRecovery,
  applyStepOverrides,
  answerDialog,
  recordedDialogType,
  promptAnswer,
  _dateValueMatches,
  _ensureChoiceMenuOpen, liveOptionIndex, _resolveChoiceOption,
  readExtractValue,
  readOnlyTitle,
  noteShortRead,
};
