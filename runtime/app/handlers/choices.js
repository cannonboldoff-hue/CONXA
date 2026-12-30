"use strict";
// Step handlers: dropdowns, checkboxes and radios.

const pageScripts = require("../page_scripts");
const { interpolate } = require("../interpolate");
const { evalOn } = require("../page/page_eval");
const { ACTION_TIMEOUT_MS } = require("../run_config");
const { ACT_AT_SCORE, nearPickNotes, matchOptions, optionsSummary, optionSelector } = require("../popups/choice");
const { runLocatorStep, checkboxValue, stepWithSelector } = require("../page/locators");
const { HANDLERS } = require("./table");
const { clickRadio } = require("./click");
const {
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
} = require("./choice");
const { ensureShownValue } = require("./shown_value");

Object.assign(HANDLERS, {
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
});
