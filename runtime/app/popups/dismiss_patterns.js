"use strict";
const crypto = require("crypto");
const { evalOn, countOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const pageScripts = require("../page_scripts");
const { stepTargets } = require("../page/locators");
const { isDecisionDialog } = require("./fork");

// Popups in a run's way (owner, 2026-12-26). The run closes none by itself, cookie notices included: popupInTheWay only
// names it, and nothing in the runtime presses Escape or a close button on one. A popup closes without a person there only
// by an answer a person gave before (a recorded step, or popup_memory.js). An advert's layer is hidden, never pressed.
// Reactive only: both run after a step was blocked, never as a sweep.

const LOOK_MS = 1200;
const AD_HOSTS = ["doubleclick.net", "googlesyndication.com", "amazon-adsystem.com", "adnxs.com"];

/** Hide the layers over the page that hold nothing but an advert network's own frame. Returns how many. */
const hideAds = async (page) => Number(await evalOn(page, pageScripts.hideAds, AD_HOSTS, LOOK_MS).catch(() => 0)) || 0;

const POPUP = "[data-conxa-popup]"; // coverProbe's mark

// Does the marked popup hold a password box: its own, one in a web component, or one in a frame inside it?
// shortcut: a frame inside that frame is not looked into; add a level when a site needs it.
// null: the page did not answer in time.
async function asksPassword(frame) {
  let unread = false;
  const has = async (root, sel) => {
    const n = await countOn(root.locator(sel), LOOK_MS);
    if (n === EVAL_TIMED_OUT) unread = true;
    return Number(n) > 0;
  };
  if (await has(frame, `${POPUP} input[type="password"]:visible`)) return true;
  const frames = frame.locator(`${POPUP} iframe:visible, iframe${POPUP}`);
  const n = Math.min(Number(await countOn(frames, LOOK_MS)) || 0, 5);
  for (let k = 0; k < n; k++) if (await has(frames.nth(k).contentFrame(), 'input[type="password"]:visible')) return true;
  return unread ? null : false;
}

/** A probed popup with all its words and boxes turned into a fingerprint (`print`): what they hold goes no further. */
function printed({ words, boxes, ...popup }) {
  return words === undefined ? popup : { ...popup, print: crypto.createHash("sha256").update(JSON.stringify([words, boxes || []])).digest("hex") };
}

// The popup, null when there is none, undefined when the page did not answer in time.
async function look(place, frame, own) {
  const found = await evalOn(place, pageScripts.coverProbe, own, LOOK_MS);
  if (found === EVAL_TIMED_OUT) return undefined;
  // `controls`: the buttons as dialogProbe gives them, so what is kept about a popup reads both the same way (PG-48).
  if (!found) return found;
  const popup = { ...found, controls: found.buttons.map((name) => ({ name })), password: await asksPassword(frame) };
  return own ? popup : printed(popup);
}

// The popup over what `target` (a locator) points at, or over the middle of the page. For a target in a frame, a popup
// in that frame or in any page around it counts.
async function popupOver(page, target) {
  const el = target ? await target.elementHandle({ timeout: LOOK_MS }).catch(() => null) : null;
  if (!el) return look(page, page);
  for (let at = el, frame = await el.ownerFrame(); at && frame; at = await frame.frameElement(), frame = frame.parentFrame()) {
    const found = await look(at, frame);
    if (found || !frame.parentFrame()) return found;
  }
  return null;
}

/** The popup in the way of `step`: { title, text, buttons, controls, dialog, modal, covers, fields, password },
 * or null. It is only read. */
async function popupInTheWay(page, step, inputs) {
  try {
    for (const target of await stepTargets(page, step, inputs)) {
      const seen = target.locator("visible=true").first();
      if (Number(await countOn(seen, LOOK_MS)) > 0) return await popupOver(page, seen);
    }
    return await popupOver(page, null);
  } catch (_) {
    return null; // the page is moving on
  }
}

// The words without the numbers in them: a countdown or a date moves, the notice is the same. Mirrors
// compiler/second_opinion.py::popup_fingerprint.
const popupFingerprint = (said) => crypto.createHash("sha256").update(`${said.title}|${said.message}`.replace(/[0-9\s]+/g, "")).digest("hex");

/** The fingerprint of the popup `selector` finds, or "". */
async function popupAt(page, selector) {
  try {
    const said = selector ? await evalOn(page.locator(selector).first(), pageScripts.popupWords, undefined, LOOK_MS) : null;
    return said && said !== EVAL_TIMED_OUT ? popupFingerprint(said) : "";
  } catch (_) { return ""; }
}

/** Is `button` (a locator) in another popup than the recorded one (`recorded`: its fingerprint, "" for a workflow built
 * before it was kept)? Returns that popup's title, or null when it is the same one, or no popup at all. */
async function otherPopup(button, recorded) {
  try {
    const el = await button.elementHandle({ timeout: LOOK_MS });
    const said = await evalOn(el, pageScripts.popupWords, undefined, LOOK_MS);
    if (said === EVAL_TIMED_OUT) return "a popup";
    // Not in a popup at all: part of the page, closed as it was recorded. shortcut: a layer the site only positions
    // (absolute, no z-index) reads as the page too; look at what it covers if one such is ever closed wrongly.
    if (!said) return recorded ? "a popup" : null;
    return recorded && popupFingerprint(said) === recorded ? null : said.title || "a popup";
  } catch (_) {
    return "a popup";
  }
}

/** Is the popup `button` (a locator) sits in one that a recorded "close this if it shows" may not answer: a sign-in, or a
 * choice? The same words can sit on another popup than the one the person closed. One that cannot be read counts as one. */
async function onlyPersonAnswers(button) {
  try {
    const el = await button.elementHandle({ timeout: LOOK_MS });
    // An older workflow also lists the popup's own box: a click there would land on whatever is in its middle.
    if (await evalOn(el, pageScripts.holdsButtons, undefined, LOOK_MS)) return true;
    const popup = await look(el, await el.ownerFrame(), true);
    if (popup === null) return false;
    // Its title and buttons alone: a line about cookies further down does not make a choice a mere notice.
    return !popup || popup.password !== false || asksToSignIn({ ...popup, text: popup.words })
      || isDecisionDialog({ title: popup.title, hasFields: popup.fields, controls: popup.buttons.map((name) => ({ name })) });
  } catch (_) {
    return true;
  }
}

const SIGNED_OUT = /\b(session|sign-?in|log-?in)\b[^.!?]{0,40}\b(expired|ended|timed out|ran out)\b|\b(sign|log) ?in again\b|\b(been|were|are( now)?) (signed|logged) ?out\b/i;
const SIGN_IN_TITLE = /^(please )?(sign|log) ?in\b/i;
// A password asked for something else: a new account, a new password, a "confirm it is you" before one action.
const OTHER_PASSWORD = /^(sign ?up|register|create|set|change|reset|choose|confirm|verify|re-?enter)\b/i;
// A password or PIN that allows one action, such as a payment: the person's to type there, signing in is no answer to it.
const FOR_AN_ACTION = /\b(approv\w*|authori[sz]\w*|confirm\w*|verify|pay|payments?|transfer|transaction|delete|release|digital(ly)? sign\w*|e-?sign)\b/i;
const NOT_NOW = /^(not now|no,? thanks|later|maybe later|skip|continue as guest)$/i;

/** Is this popup (popupInTheWay) the site asking the person to sign in again, and not only offering it? */
function asksToSignIn(popup) {
  if (!popup || OTHER_PASSWORD.test(popup.title)) return false;
  const words = `${popup.title}. ${popup.text}`;
  if (SIGNED_OUT.test(words)) return true;
  if (FOR_AN_ACTION.test(`${words} ${popup.buttons.join(" ")}`) && popup.password) return false;
  if (popup.password) return true;
  return SIGN_IN_TITLE.test(popup.title) && !popup.buttons.some((b) => NOT_NOW.test(b));
}

module.exports = { hideAds, printed, popupAt, otherPopup, popupFingerprint, popupInTheWay, onlyPersonAnswers, asksToSignIn };
