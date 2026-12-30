"use strict";
// The run slot and the host lock: taken for a fresh run, and again for a run that let go of them during a hand-over.

const path = require("path");
const { teardownExecBrowser, _resolveGroup: resolveGroup } = require("../../browser");
const { resolveTargetHosts } = require("../../runs/target_hosts");

// Per-external-host mutual exclusion (RT-3 follow-up) — two runs touching the SAME external
// platform serialize against each other; runs on different platforms stay fully parallel.
const hostLock = require("../../runs/host_lock");
const runSlot = require("../../runs/run_slot");
const { CONXA_DATA_DIR } = require("../settings");
const { log } = require("../logger");
const { _withCallees } = require("../skill_index");

// One queue for every run on this computer (run_slot.js): a run waits here for its turn, then the slot is
// released together with the host lock, at every place that releases that lock.
async function takeRunSlot(r) {
  r.exec.waitingForSlot = true;
  const slot = await runSlot.acquire(CONXA_DATA_DIR, `${r.runId}:${r.primary.entry.slug}`, {
    isDone: r.execCancelled,
    // The phase gives Stop its run id before any step has started, and tells the run screen why it waits.
    onWait: () => { log("info", "run_waiting_for_turn", { run_id: r.runId, skill: r.primary.entry.slug }); r.phase("waiting_for_turn"); },
  });
  r.exec.waitingForSlot = false;
  return slot;
}
const _withSlot = (slot, release) => () => { try { release(); } finally { slot.release(); } };

async function relockAfterHandover(r) {
  const _targetHosts = resolveTargetHosts(_withCallees(r.resolved), { resolveGroup });
  const _slot = await takeRunSlot(r);
  if (!_slot.release) {
    try { await r.page.close(); } catch (_) {}
    await teardownExecBrowser({ browser: r.browser, context: r.context, hostOwned: r.hostOwned, runId: r.hostRunId });
    throw Object.assign(new Error("Execution cancelled while waiting for its turn after hand-over."), { cancelled: true });
  }
  r.exec.waitingForHost = _targetHosts;
  const _lock = await hostLock.acquireHosts(_targetHosts, { runId: r.runId, slug: r.primary.entry.slug }, {
    isDone: r.execCancelled,
    locksDir: path.join(CONXA_DATA_DIR, "locks"),
  });
  r.exec.waitingForHost = null;
  if (!_lock.release) {
    _slot.release();
    // The park slot is already empty (adopted and cleared by the resume files) — discardPark has
    // nothing left to find, so close what we already destructured by hand. A hand-over
    // park is always a visible (watch:true), uncached browser (see the watch-forcing
    // check in server/execute/admit.js), so there is no cache lease to release here.
    try { await r.page.close(); } catch (_) {}
    await teardownExecBrowser({ browser: r.browser, context: r.context, hostOwned: r.hostOwned, runId: r.hostRunId });
    throw Object.assign(new Error("Execution cancelled while re-acquiring a platform lock after hand-over."), {
      cancelled: true,
      hostLockWait: { host: _lock.host, blockerRunId: _lock.blocker && _lock.blocker.runId, blockerSkill: _lock.blocker && _lock.blocker.skill },
    });
  }
  r.hostRelease = _withSlot(_slot, _lock.release);
  r.phase("host_lock_reacquired");
}

async function lockFresh(r, _targetHosts) {
  const _slot = await takeRunSlot(r);
  if (!_slot.release) {
    throw Object.assign(new Error("Execution cancelled while waiting for its turn."), { cancelled: true, slotWait: true });
  }
  r.exec.waitingForHost = _targetHosts;
  const _lock = await hostLock.acquireHosts(_targetHosts, { runId: r.runId, slug: r.primary.entry.slug }, {
    isDone: r.execCancelled, // same cancel/deadline check runPlan uses — see host_lock.js
    locksDir: path.join(CONXA_DATA_DIR, "locks"),
  });
  r.exec.waitingForHost = null;
  if (!_lock.release) {
    _slot.release();
    // _execCancelled() already flipped exec.deadlineExceeded (and logged/emitted it) if
    // that's why we gave up, or exec.cancelRequested was already true — either way this is
    // now indistinguishable, to the catch block in server/execute.js, from a cancellation/deadline hit
    // inside runPlan itself. hostLockWait carries the extra context for the message there.
    throw Object.assign(new Error("Execution cancelled while waiting for a platform lock."), {
      cancelled: true,
      hostLockWait: { host: _lock.host, blockerRunId: _lock.blocker && _lock.blocker.runId, blockerSkill: _lock.blocker && _lock.blocker.skill },
    });
  }
  r.hostRelease = _withSlot(_slot, _lock.release);
  r.phase("host_lock_acquired");
}

module.exports = { relockAfterHandover, lockFresh };
