"use strict";
// Watching the page between steps: load waits, waiting for it to answer, app observations,
// dialog observation and parking for a blocker.

const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const pageStatus = require("../page/page_status");
const appKnowledge = require("../popups/app_knowledge");
const { PAGE_LOAD_TIMEOUT_MS } = require("../run_config");
const { isNonIdempotent } = require("../step_utils");
const { printed } = require("../popups/dismiss_patterns");

// Step types that may trigger a real page navigation and need waitForLoadState after them.
// tab_open/tab_switch/popup are included so the first real step after a tab-boundary marker
// gets a load wait too — the marker itself is a no-op, but the tab it names may still be
// mid-navigation (e.g. a target=_blank popup that opens at about:blank).
const NAVIGATION_STEP_TYPES = new Set([
  "navigate", "browser_back", "browser_forward", "click", "dblclick", "right_click", "repeat_click",
  "keyboard_shortcut",
  "if_present", "try_dismiss", "wait_for_one_of", "outcome_fork",
  "tab_open", "tab_switch", "popup",
]);

// Only wait for page load when the previous step could have triggered navigation.
async function waitForPageLoad(page, prevType) {
  if (!prevType || !NAVIGATION_STEP_TYPES.has(prevType)) return;

  await page.waitForLoadState("domcontentloaded", { timeout: PAGE_LOAD_TIMEOUT_MS }).catch(() => {});
  if (process.env.CONXA_WAIT_NETWORKIDLE === "1") {
    // networkidle never fires on analytics-heavy sites, so it never inherits the full
    // page-load budget — capped independently of how high PAGE_LOAD_TIMEOUT_MS is set.
    await page.waitForLoadState("networkidle", { timeout: Math.min(PAGE_LOAD_TIMEOUT_MS, 8000) }).catch(() => {});
  }
}

// EZ-32: a button pressed while the page is still waiting for the answer to what the last step started (a name being
// checked) is often ignored, and the step then waits out its whole result time for nothing. Before a step that cannot be
// done twice, give those requests a short time to be answered. Only requests to the page's own host that started
// moments ago count (a page's long-lived connection or another site's tracker never holds a step), and the wait ends at
// WAIT_FOR_PAGE_MS whatever is left: the step then runs as it always did.
const WAIT_FOR_PAGE_MS = 10000;

const WAIT_FOR_PAGE_RECENT_MS = 15000;

async function waitForPageToAnswer(ctx, page, step, i) {
  if (!isNonIdempotent(step)) return;
  const t0 = Date.now();
  while (pageStatus.pendingRequests(page, t0 - WAIT_FOR_PAGE_RECENT_MS) > 0 && Date.now() - t0 < WAIT_FOR_PAGE_MS) {
    if (ctx.cancelCheck && ctx.cancelCheck()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (Date.now() - t0 >= 300) appendRecoveryEvent({ event: "waited_for_page", slug: ctx.slug, step_index: i, waited_ms: Date.now() - t0 });
}

// Before a run stops on a popup nothing answers, the pointer is taken off the page ONCE and the page is looked at again.
// Only a surface that is gone after that is excused (a hover card closes when its hover ends); a real question stays, and
// a native dialog or an unreadable page is never excused. Moving the pointer clicks, types and answers nothing. The
// outcome is the measured disappearance itself, never a guess from words or from who put the pointer there.
const PARK_RECHECK_MS = 400;

async function parkAndRecheck(page, ctx, blocking) {
  if (!blocking || blocking.native) return blocking;
  try {
    const spot = await evalOn(page, pageScripts.neutralPoint, undefined, 2000);
    if (!spot || spot === EVAL_TIMED_OUT || !page.mouse || typeof page.mouse.move !== "function") return blocking;
    await page.mouse.move(spot.x, spot.y);
    await new Promise((resolve) => setTimeout(resolve, PARK_RECHECK_MS));
  } catch (_) { return blocking; }
  return observeDialog(page, ctx);
}

function safePageUrl(page) {
  try { return page.url(); } catch (_) { return ""; }
}

// Tell the fleet's app map about a decision popup this run could not place, scrubbed down to its
// shape (scrub.js). Telemetry only: never read back by the run, never fails it.
function emitAppObs(tracker, si, url, title, labels, known) {
  try {
    const surface = fork.classifySurface({ title, controls: (Array.isArray(labels) ? labels : []).map((name) => ({ name })) });
    const obs = appKnowledge.observation(url, { title, labels, known, surface });
    if (obs) tracker.emit("app_obs", { si, ...obs });
  } catch (_) { /* advisory */ }
}

// What dialog is showing right now. A native alert/confirm/prompt blocks the page's JS thread
// (page.evaluate would just time out), so the queued Playwright Dialog is checked first; a DOM
// dialog comes from page_scripts.dialogProbe. Never throws: an unreadable page reads as "nothing
// open", and the fork then falls through to its clean path.
async function observeDialog(page, ctx) {
  const queued = ctx && Array.isArray(ctx.dialogQueue) ? ctx.dialogQueue[0] : null;
  if (queued) {
    const type = typeof queued.type === "function" ? queued.type() : "";
    const message = typeof queued.message === "function" ? queued.message() : "";
    const controls = [{ tag: "button", role: "button", name: "OK", text: "OK" }];
    if (type === "confirm" || type === "prompt") controls.push({ tag: "button", role: "button", name: "Cancel", text: "Cancel" });
    return { native: true, title: type, text: String(message || ""), controls };
  }
  try {
    const probe = await evalOn(page, pageScripts.dialogProbe, true);
    return probe && probe !== EVAL_TIMED_OUT ? printed(probe) : null;
  } catch (_) {
    return null;
  }
}

module.exports = {
  NAVIGATION_STEP_TYPES,
  waitForPageLoad,
  waitForPageToAnswer,
  safePageUrl,
  emitAppObs,
  observeDialog,
  parkAndRecheck,
};
