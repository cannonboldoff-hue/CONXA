"use strict";
// The endings every stage of a run shares: ending a call early, closing the browser down and parking a page.

const { releaseCachedBrowser, teardownExecBrowser } = require("../../browser");
const { closeExtraTabs } = require("../../page/tabs");
const { capturePageFingerprint } = require("../../recovery/recovery_park");
const _setParkedRecovery    = require("../../recovery/recovery_park").setParked;
const runRegistry = require("../../runs/run_registry");
const { _producedInputs } = require("../skill_index");
const { detachContextListeners } = require("./listeners");

// What a stage returns when the call goes on; anything else it returns is the call's answer.
const GO_ON = Symbol("go_on");

async function endEarly(r, { receipt = true } = {}) {
  if (r.abortSignal) r.abortSignal.removeEventListener("abort", r.onAbort);
  runRegistry.end(r.runId);
  if (receipt) await r.receiptFlush;
  await r.tracker.flush();
  r.tracker.destroy();
}

async function closeDown(r, { failedPage, closedPhase } = {}) {
  try {
    if (r.page) await r.page.close().catch(() => {});
    if (failedPage && failedPage !== r.page) await failedPage.close().catch(() => {});
    await closeExtraTabs(r.openedTabs);
    detachContextListeners(r);
    if (r.watch) {
      await teardownExecBrowser({ browser: r.browser, context: r.context, hostOwned: r.hostOwned, runId: r.hostRunId });
      if (closedPhase) r.phase("browser_closed");
    }
  } finally { // whatever failed above, the next run on this computer must not wait for this one (RT-23)
    releaseCachedBrowser(r.leaseKey); // no-op when _leaseKey is null (watch mode, or uncached)
    r.hostRelease?.();
  }
}

// The timer starts before the awaited fingerprint and the park is stored after it. -> the timer
async function parkPage(r, page, { ttlMs, onExpire, releaseLock = false, pauseRunId = true, fingerprint = true }, own) {
  if (releaseLock && r.hostRelease) { try { r.hostRelease(); } catch (_) {} }
  const timer = setTimeout(onExpire, ttlMs);
  if (timer.unref) timer.unref();
  _setParkedRecovery(r.parkKey, { slug: r.primary.entry.slug, workspace_id: r.primary.entry.workspace_id,
    page, context: r.context, browser: r.browser, hostOwned: r.hostOwned, runId: r.hostRunId, ...(pauseRunId ? { pauseRunId: r.runId } : {}), watch: r.watch, ...own, timer, producedInputs: _producedInputs(r.primary),
    pageFingerprint: fingerprint ? await capturePageFingerprint(page) : null,
    leaseKey: r.leaseKey, hostRelease: releaseLock ? null : r.hostRelease,
    attachPageListeners: r.attachPageListeners, trackOpenedTab: r.trackOpenedTab });
  return timer;
}

module.exports = { GO_ON, endEarly, closeDown, parkPage };
