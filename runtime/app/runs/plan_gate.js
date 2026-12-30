"use strict";
/**
 * plan_gate.js — a company whose plan has ended gets no runs or schedules on its computers.
 * The cloud sends `plan: {active, paid_until}` with every sign-in and sync; sync.js and the sign-in
 * keep it in the workspace's pack.json, so the answer is known offline. No plan recorded (an older
 * pack, or a computer that has not synced yet) means the plan is on: this never stops a run on a guess.
 */
const fs = require("fs");
const path = require("path");

const ENDED_MESSAGE =
  "Your company's plan has ended, so workflows are paused on this computer. Nothing is lost: " +
  "ask your admin to renew the plan and everything runs again after the next sync.";

// `plan` is pack.plan; `nowMs` is injectable for tests. paid_until is epoch seconds.
function hasEnded(plan, nowMs = Date.now()) {
  if (!plan || typeof plan !== "object") return false;
  if (plan.active === false) return true;
  const until = Number(plan.paid_until);
  return Number.isFinite(until) && until > 0 && nowMs >= until * 1000;
}

function endedFor(skillPacksDir, workspaceId, nowMs = Date.now()) {
  try {
    const pack = JSON.parse(fs.readFileSync(path.join(skillPacksDir, workspaceId, "pack.json"), "utf8"));
    return hasEnded(pack.plan, nowMs);
  } catch (_) {
    return false;
  }
}

module.exports = { ENDED_MESSAGE, hasEnded, endedFor };
