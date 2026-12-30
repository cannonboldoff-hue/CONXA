"use strict";
// Marks a chosen element so a later action finds that one element (owns the mark counter).

const pageScripts = require("../page_scripts");
const { evalOn, countOn, withDeadline, DEFAULT_EVAL_DEADLINE_MS, EVAL_TIMED_OUT } = require("../page/page_eval");

// Playwright's nth(i) is read again at action time, so a page that adds elements in between moves it onto another one.
// A chosen element is therefore marked inside the evaluate that chooses it and found by that mark (MD-24).
let pinCount = 0;
const newPin = () => `data-conxa-pin-${Date.now().toString(36)}-${++pinCount}`;

// The marked element, with `stillThere()`: exactly one carries the mark and `holds` still says it is the one (the page
// can copy a node, or redraw it with other words).
function held(root, pin, holds) {
  const loc = root.locator(`[${pin}]`);
  loc.stillThere = async () => {
    const look = async () => (await countOn(loc)) === 1 && (!holds || (await holds(loc)));
    return (await withDeadline(look, Date.now() + DEFAULT_EVAL_DEADLINE_MS, false).catch(() => false)) === true;
  };
  return loc;
}

// The one element `found` matches, held by a mark; null when it is gone or has company by now.
async function pinOnly(root, found) {
  const pin = newPin();
  const done = await evalOn(found, pageScripts.pinElement, pin).then((v) => v !== EVAL_TIMED_OUT, () => false);
  return done ? held(root, pin) : null;
}

module.exports = { newPin, held, pinOnly };
