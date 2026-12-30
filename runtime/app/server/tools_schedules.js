"use strict";
// The schedule tools and the schedule store they share.

const authManager = require("../sign_in/auth_manager");
const { scheduleRefusal } = require("../run");
const { _resolveGroup: resolveGroup } = require("../browser");
const { resolveTargetHosts } = require("../runs/target_hosts");
const { CONXA_DATA_DIR } = require("./settings");
const { log } = require("./logger");
const { _resolveSkill, _loadSkillSteps } = require("./skill_index");
const { text, err } = require("./replies");

// ─── Scheduler store (PROD-5) ─────────────────────────────────────────────────
// Lazy — only the schedule tools touch it. Inputs are encrypted at rest under a
// dedicated machine keychain entry; list_schedules surfaces metadata ONLY (never
// decrypted input values) so chat transcripts can't echo them back.
let _schedulerStoreInst = null;
function _schedulerStore() {
  if (!_schedulerStoreInst) {
    _schedulerStoreInst = require("../schedule/scheduler_store").createStore({
      dataDir: CONXA_DATA_DIR,
      getSessionKeyFn: () => authManager.getSessionKey("scheduler-v1", log),
      log,
    });
  }
  return _schedulerStoreInst;
}

// ── create_schedule (PROD-5) ─────────────────────────────────────────────────
// Validates slug + cron up front, stores inputs encrypted locally, and returns the
// platforms this schedule will serialize against — so an agent can tell the user
// that two schedules touching the same app will queue behind each other.
async function createSchedule(args) {
    const entry = _resolveSkill(String(args.slug || ""), args.workspace_id ? String(args.workspace_id) : null);
    if (!entry) return err(`Skill not found: ${args.slug}. Call list_skills first.`);
    // Engine v2 C4: a skill with an agent span needs someone or an AI in the loop on every run; a schedule has neither.
    if (entry.manifest && entry.manifest.uses_agent === true) {
      let steps = [];
      try { steps = _loadSkillSteps(entry); } catch (_) { /* unreadable: refused with the AI wording */ }
      return err(scheduleRefusal(entry.manifest.name, steps));
    }
    let rec;
    try {
      rec = await _schedulerStore().create({
        slug: entry.slug,
        workspace_id: entry.workspace_id,
        cron: String(args.cron || ""),
        name: args.name ? String(args.name) : undefined,
        inputs: (args.inputs && typeof args.inputs === "object") ? args.inputs : {},
        catchup_grace_minutes: args.grace_minutes !== undefined ? Number(args.grace_minutes) : undefined,
        list: args.list && typeof args.list === "object" ? args.list : undefined,
      });
    } catch (e) {
      return err(`Could not create schedule: ${e.message}`);
    }
    const next = require("../schedule/cron_lite").nextAfter(rec.cron, new Date());
    await _schedulerStore().update(rec.id, { next_run_at: next ? next.toISOString() : null });
    let targetHosts = [];
    try {
      targetHosts = resolveTargetHosts([{ entry }], { resolveGroup });
    } catch (_) {}
    return text(JSON.stringify({
      created: true,
      id: rec.id,
      name: rec.name,
      skill: rec.slug,
      workspace_id: rec.workspace_id,
      cron: rec.cron,
      enabled: rec.enabled,
      next_run_at: next ? next.toISOString() : null,
      note: "Runs headlessly on this machine even when no chat app is open. Two schedules touching the same platform never run at the same time.",
      target_hosts: targetHosts,
    }, null, 2));
}

// ── list_schedules (PROD-5) — metadata only; input VALUES never leave the machine's store ──
async function listSchedules(args) {
    // `_with_inputs` is the app's own Schedule screen asking what each one will type; the tool list never offers it.
    const schedules = args._with_inputs === true
      ? (await _schedulerStore().list()).map(({ inputs_enc, inputs_decrypt_failed, ...rest }) => rest)
      : _schedulerStore().listMeta();
    return text(JSON.stringify({
      schedules,
      hint: "Pass one of these ids to delete_schedule. Use execute_skill to run a skill right now.",
    }, null, 2));
}

// ── update_schedule: pause or resume one schedule (its stored `enabled`; the daemon skips a disabled one) ──
async function updateSchedule(args) {
    try {
      const rec = await _schedulerStore().update(String(args.id || ""), { enabled: args.enabled === true });
      return text(JSON.stringify({ id: rec.id, enabled: rec.enabled }));
    } catch (e) {
      return err(`Could not change schedule: ${e.message}`);
    }
}

// ── run_schedule_now: ask the scheduler's own process to run it (one at a time, same lock as any run) ──
async function runScheduleNow(args) {
    const id = String(args.id || "");
    if (!_schedulerStore().listMeta().some((s) => s.id === id)) return err(`No such schedule: ${id}`);
    const sent = await require("../scheduler_cli")._sendCommand(CONXA_DATA_DIR, { type: "run_now", schedule_id: id });
    return text(JSON.stringify({ started: sent, id, ...(sent ? {} : { reason: "The part of Conxa that runs schedules is not running." }) }));
}

// ── delete_schedule (PROD-5) ─────────────────────────────────────────────────
async function deleteSchedule(args) {
    try {
      const ok = _schedulerStore().remove(String(args.id || ""));
      return text(JSON.stringify({ deleted: ok, id: String(args.id || "") }));
    } catch (e) {
      return err(`Could not delete schedule: ${e.message}`);
    }
}

module.exports = { createSchedule, listSchedules, updateSchedule, runScheduleNow, deleteSchedule };
