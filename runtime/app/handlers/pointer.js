"use strict";
// Step handlers: clicks, hover, focus and drag.

const { ACTION_TIMEOUT_MS, SECONDARY_ACTION_TIMEOUT_MS } = require("../run_config");
const { asObject } = require("../step_utils");
const {
  PRIMARY,
  markMayHaveActed,
  withLocator,
  withLocatorPair,
  runLocatorStep,
  hasTarget,
  walkHoverChain,
  parseDragSelectors,
} = require("../page/locators");
const { HANDLERS } = require("./table");
const { MAX_REPEAT_CLICKS, clickWithWitness } = require("./click");
const { confirmedPick, pickSuggestion } = require("./suggestions");

Object.assign(HANDLERS, {
  // A click the person repeated on purpose ("Add Element" x 50): the compiled step carries `count`. Each click resolves
  // afresh (the page changes under it) and goes through the same click-received check as a single click, with a short
  // pause so the page can react. Capped, and one failed click stops the run: never "most of them". Once one press was made,
  // `partlyDone` keeps the settle retry and recovery from starting the count over (run/step/verdicts.js, cascade.js).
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
});
