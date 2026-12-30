"use strict";
// Step handlers: check, assert and wait_until.

const { interpolate } = require("../interpolate");
const { SECONDARY_ACTION_TIMEOUT_MS } = require("../run_config");
const { asObject } = require("../step_utils");
const { pollPositive } = require("../proof/assertions");
const { withLocator } = require("../page/locators");
const { HANDLERS } = require("./table");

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
// ~210 s a whole MCP call may run (server/settings.js EXECUTION_DEADLINE_MS).
const WAIT_UNTIL_DEFAULT_MS = 30000;
const WAIT_UNTIL_MAX_MS = 120000;

Object.assign(HANDLERS, {
  // check/assert compile to the identical {kind, pattern|url|selector|text} shape via
  // _saved_check_like_step (skill_package_builder_saved_skill.py) — "check" and "assert" are two
  // step types only for the editor's own UI wording; the runtime evaluates them the same way.
  // An unrecognized kind is a compiler/runtime version mismatch, never a silent pass.
  check: (page, step, inputs) => _evaluateCheckLikeStep(page, step, inputs),

  assert: (page, step, inputs) => _evaluateCheckLikeStep(page, step, inputs),

  // Waits for something that happens on its own: an element shows or goes, text appears, the address
  // gains a fragment, the page finishes loading. Event waits only -- one MCP call is cut off at about
  // 210 s (server/settings.js EXECUTION_DEADLINE_MS), so a single wait never runs longer than 120 s, and a clock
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
});
