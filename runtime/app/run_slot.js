"use strict";
/**
 * run_slot.js — one queue for every run on this computer (LF-10). The app and the scheduler each start their own
 * engine, so without this a scheduled run and a run the person started could both go at once on a modest laptop.
 * A run takes one of CONXA_MAX_CONCURRENT_RUNS slots (default 1), kept as heartbeat lock files under
 * <data>/locks/ (file_lock.js); a run that finds them all taken waits its turn. Disk trouble fails open.
 */

const path = require("path");
const fileLock = require("./file_lock");
const { scheduledParallel } = require("./low_priority");

const slotName = (i) => `run-slot-${i}`;

/**
 * Wait for a free slot (or `isDone()`), then hold it. Resolves `{ release }`, or `{ waited: true }` with no
 * release when `isDone` ended the wait. `onWait` is called once, when the first try finds every slot taken.
 */
async function acquire(dataDir, holder, { env = process.env, isDone, onWait, pollMs = 250, staleMs } = {}) {
  const locksDir = path.join(dataDir, "locks");
  const n = scheduledParallel(env);
  let announced = false;
  for (;;) {
    for (let i = 0; i < n; i++) {
      let got;
      try {
        got = await fileLock.acquireFileLocks([slotName(i)], holder, { locksDir, isDone: () => true, pollMs, ...(staleMs ? { staleMs } : {}) });
      } catch (_) { return { release: () => {} }; }
      if (got.ok) return { release: got.release };
      if (got.fsError) return { release: () => {} };
    }
    if (isDone && isDone()) return { waited: true };
    if (!announced) { announced = true; if (onWait) onWait(); }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** True when every slot is held by some other live process: a scheduler tick uses it to hold work back. */
function allBusy(dataDir, { env = process.env, now = Date.now, pidAlive } = {}) {
  const held = fileLock.activeFileLocks(path.join(dataDir, "locks"));
  const alive = pidAlive || ((pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } });
  let busy = 0;
  for (const rec of held) {
    if (!rec.host.startsWith("run-slot-")) continue;
    const age = now() - new Date(rec.heartbeat_at || 0).getTime();
    if (alive(rec.pid) && age <= 15000) busy += 1;
  }
  return busy >= scheduledParallel(env);
}

module.exports = { acquire, allBusy };
