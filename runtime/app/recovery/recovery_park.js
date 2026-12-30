"use strict";
/**
 * recovery_park.js — state for the parked failed page used by agent-mediated
 * (Tier 3/4) cross-call recovery, extracted from server.js.
 *
 * Agent-mediated recovery is inherently cross-call: the runtime fails a step → returns a
 * recovery request to Claude → Claude resumes with a corrected selector. If the failed page
 * were torn down, the resume would begin on a blank page and `resume_from` would skip the
 * navigation that established state — so the agent's *correct* selector would act on the WRONG
 * (blank) page and fail again. We instead PARK the live failed page (browser+context+page) and
 * resume the override on it, so recovery operates on the exact DOM the agent reasoned about. A
 * TTL closes the park if the agent never resumes, so a browser is never leaked.
 *
 * Keyed per `${workspace_id}:${slug}` (RT-3) rather than a single process-wide slot — with
 * multiple runs live at once, run B failing must never discard run A's parked recovery window.
 */
const crypto = require("crypto");
const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { teardownExecBrowser } = require("../browser");

// Small headroom so incidental noise (a live clock, an ad slot) doesn't false-flag divergence.
const PARK_DIVERGENCE_TOLERANCE = 3;

const _parks = new Map(); // "${workspace_id}:${slug}" -> park

function parkKey(workspace_id, slug) {
  return `${workspace_id}:${slug}`;
}

function getParked(key) {
  return _parks.get(key) || null;
}

/** The key of the park a run paused into, by the run id the caller was told (or the browser's original one). */
function keyForRun(runId) {
  for (const [key, park] of _parks) if (park.pauseRunId === runId || park.runId === runId) return key;
  return null;
}

function setParked(key, park) {
  if (park) _parks.set(key, park);
  else _parks.delete(key);
}

// Cheap page-state token (url + interactive-element count + a hash of visible body text) —
// the same page-fingerprint concept used for pre-exec drift detection, reused here to answer
// "has the parked page moved since the recovery request described it?" (SPA re-render, a
// background timer, a websocket push can all mutate a parked page while the agent reasons).
// Not a security/identity hash — collision tolerance is intentionally loose.
async function capturePageFingerprint(page) {
  try {
    const url = page.url();
    const fp = await evalOn(page, pageScripts.pageFingerprint);
    if (fp === EVAL_TIMED_OUT) return null;
    const { interactiveCount, text } = fp;
    return { url, interactiveCount, domHash: crypto.createHash("sha256").update(text).digest("hex") };
  } catch (_) {
    return null;
  }
}

async function discardPark(key, reason, log) {
  const park = _parks.get(key);
  _parks.delete(key);
  if (!park) return;
  clearTimeout(park.timer);
  if (log) log("info", "recovery_park_discarded", { slug: park.slug, reason });
  try { await park.page.close(); } catch (_) {}
  // Headless browsers are owned by browser.js's per-workspace cache (idle-closed there, or
  // released back to the cache — see releaseCachedBrowser). A watch (visible) browser is not
  // cached, so close it here — teardownExecBrowser skips the actual close for a host-owned
  // (Execute-panel) browser/context and tells Execute to destroy the view instead of tearing
  // down its whole browser process (see browser/contexts.js's header comment on that function).
  if (park.watch) {
    await teardownExecBrowser({ browser: park.browser, context: park.context, hostOwned: park.hostOwned, runId: park.runId });
  }
}

// Process shutdown only — closes every parked page/browser regardless of key.
async function discardAllParks(log) {
  await Promise.all([..._parks.keys()].map((key) => discardPark(key, "shutdown", log)));
}

module.exports = {
  PARK_DIVERGENCE_TOLERANCE,
  parkKey,
  getParked,
  keyForRun,
  setParked,
  capturePageFingerprint,
  discardPark,
  discardAllParks,
};
