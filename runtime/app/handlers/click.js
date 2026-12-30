"use strict";
// Clicking with proof the element got the click, and ticking radios.

const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { ACTION_TIMEOUT_MS } = require("../run_config");
const { markMayHaveActed, clickFirst } = require("../page/locators");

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

const MAX_REPEAT_CLICKS = 200;

module.exports = { MAX_REPEAT_CLICKS, clickWithWitness, clickRadio };
