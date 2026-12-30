"use strict";
// Step handlers: waiting, navigating, history, scrolling, screenshots and tab markers.

const pageScripts = require("../page_scripts");
const { interpolate, leftoverPlaceholders, inputsReferenced } = require("../interpolate");
const { evalOn } = require("../page/page_eval");
const { capture } = require("../page/page_geometry");
const { PAGE_LOAD_TIMEOUT_MS, SECONDARY_ACTION_TIMEOUT_MS } = require("../run_config");
const { PRIMARY, withLocator, hasTarget } = require("../page/locators");
const { HANDLERS } = require("./table");
const { NOOP_STEP_TYPES } = require("./plan_steps");

Object.assign(HANDLERS, {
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

  screenshot: async (page) => {
    await capture(page, { type: "png", timeout: SECONDARY_ACTION_TIMEOUT_MS });
  },
});

for (const type of NOOP_STEP_TYPES) {
  HANDLERS[type] = async () => {};
}

// The `page` handed to these handlers is already the resolved target tab (resolveStepPage ran
// before executeStep for this step like every other) — there is nothing left to do here.
HANDLERS["tab_open"] = async () => {};
HANDLERS["tab_switch"] = async () => {};
HANDLERS["popup"] = async () => {};
