"use strict";
// Step handlers: typing and keyboard shortcuts.

const { interpolate, typedText } = require("../interpolate");
const { ACTION_TIMEOUT_MS } = require("../run_config");
const { asObject } = require("../step_utils");
const { markMayHaveActed, runLocatorStep, parseKeyboardShortcut } = require("../page/locators");
const { HANDLERS } = require("./table");
const { noteRun } = require("./run_notes");
const { suggestionWords, pickSuggestion } = require("./suggestions");
const { clipboardError } = require("./clipboard");

Object.assign(HANDLERS, {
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
});
