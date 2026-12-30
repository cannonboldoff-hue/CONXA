"use strict";
// What is kept beside a parked recovery page, and the one way a park is closed.

const { sameAddress } = require("../run");
const { releaseCachedBrowser } = require("../browser");
const runRegistry = require("../runs/run_registry");
const { log } = require("./logger");

const _getParkedRecovery    = require("../recovery/recovery_park").getParked;
const _discardParkImpl      = require("../recovery/recovery_park").discardPark;

// BUILD-106 (1): a park key whose question about the page's own OK/Cancel box got no answer in time -> that step's
// index. The box was answered Cancel and the park closed; the late answer is told the run ended as "couldn't confirm".
const _unansweredNativeBoxes = new Map();
// PG-35: park key -> hash of the steps its last fresh run was given. An answer belongs to those steps only.
const _stepsRun = new Map();
// Open `url` again: true when the page ends up there, and not at a sign-in or a start page it was sent on to.
async function _opensAt(page, url) {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    if (!sameAddress(page.url(), url)) return false;
    await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {}); // a page can send itself on by script
    return sameAddress(page.url(), url);
  } catch (_) {
    return false;
  }
}

// RT-3: parks are keyed per skill (`${workspace_id}:${slug}`), not a single process-wide slot —
// discarding one run's park must never touch a sibling run's parked recovery window.
// Releases the park's browser lease and host lock (if it held either — see browser.js's
// getCachedBrowser/releaseCachedBrowser and host_lock.js) after tearing the park down. Without
// this, a discarded headless park's browser would stay leased forever (nothing left to release
// it), and — worse — a discarded park's host lock would stay held forever, permanently blocking
// every future run that needs the same platform.
function _discardPark(key, reason) {
  const park = _getParkedRecovery(key);
  const leaseKey = park && park.leaseKey;
  const hostRelease = park && park.hostRelease;
  if (park) {
    if (park.armed) park.armed.disarm().catch(() => {}); // Done, or a finished sign-in, must not start a closed run again
    runRegistry.endPaused(park.pauseRunId || park.runId, reason);
  }
  return _discardParkImpl(key, reason, log).then(() => {
    if (leaseKey) releaseCachedBrowser(leaseKey);
    if (hostRelease) hostRelease();
  });
}

module.exports = { _unansweredNativeBoxes, _stepsRun, _opensAt, _discardPark };
