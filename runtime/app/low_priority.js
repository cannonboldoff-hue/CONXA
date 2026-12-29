"use strict";
// low_priority.js — running a workflow must not make the person's computer feel slow (docs/archive/design/Positioning-Local-First.md
// section 15). Priority is inherited, so lowering this process also lowers the browser it opens.

const os = require("os");

function lowerPriority(env, log = () => {}) {
  if (env.CONXA_LOW_PRIORITY !== "1") return;
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch (e) {
    log("warn", "priority_not_lowered", { error: e.message });
  }
}

/** How many scheduled runs may be going at once; the rest wait their turn. */
function scheduledParallel(env) {
  return Math.max(1, Number(env.CONXA_MAX_CONCURRENT_RUNS) || 1);
}

module.exports = { lowerPriority, scheduledParallel };
