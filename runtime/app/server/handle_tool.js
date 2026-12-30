"use strict";
// One tool call: records how a run ended, then hands the name to its tool.

const accessRefused = require("../sign_in/access_refused");
const runRegistry = require("../runs/run_registry");
const { getSkillIndex, _resolveSkill } = require("./skill_index");
const { setHandler } = require("./reenter");
const { err } = require("./replies");
const { _newRunId } = require("./sign_in_wait");
const { listSkills, getSkillInputs } = require("./tools_skills");
const { cancelExecution, getExecutionStatus, getRuntimeStatus } = require("./tools_runs");
const { checkSignIns, authenticate } = require("./tools_signin");
const { createSchedule, listSchedules, updateSchedule, runScheduleNow, deleteSchedule } = require("./tools_schedules");
const { execute } = require("./execute");

// ─── Tool handler ─────────────────────────────────────────────────────────────

// The one place every run ends, whichever of its many return paths it took — so this is where a
// run's outcome is recorded for get_execution_status (it used to be recorded only after a sign-in
// wait), and where a refused installation key is said in plain words.
async function _handleTool(name, args, extra) {
  if (name !== "execute_skill" && name !== "execute_sequence") return _handleToolCall(name, args, extra);
  const runId = args._run_id ? String(args._run_id) : _newRunId();
  const res = await _handleToolCall(name, { ...args, _run_id: runId }, extra);
  const first = name === "execute_sequence" ? ((Array.isArray(args.skills) && args.skills[0]) || {}) : args;
  runRegistry.recordCallResult(runId, String(first.skill || ""), res, { continuation: !!args._run_id });
  const runs = name === "execute_sequence" ? (Array.isArray(args.skills) ? args.skills : []) : [args];
  if (res && Array.isArray(res.content) && accessRefused.refusedWorkspaces().length && runs.some((r) => {
    const entry = r && r.skill ? _resolveSkill(String(r.skill), r.workspace_id ? String(r.workspace_id) : null) : null;
    return entry && accessRefused.isRefused(entry.workspace_id);
  })) {
    res.content.push({ type: "text", text: accessRefused.REFUSED_MESSAGE });
  }
  return res;
}

async function _handleToolCall(name, args, extra) {
  if (name === "list_skills") return listSkills(args);
  if (name === "get_skill_inputs") return getSkillInputs(args);
  if (name === "cancel_execution") return cancelExecution(args);
  if (name === "get_execution_status") return getExecutionStatus(args);
  if (name === "check_sign_ins") return checkSignIns(args);
  if (name === "authenticate") return authenticate(args);
  if (name === "get_runtime_status") return getRuntimeStatus();
  if (name === "create_schedule") return createSchedule(args);
  if (name === "list_schedules") return listSchedules(args);
  if (name === "update_schedule") return updateSchedule(args);
  if (name === "run_schedule_now") return runScheduleNow(args);
  if (name === "delete_schedule") return deleteSchedule(args);
  if (name === "execute_skill" || name === "execute_sequence") return execute(name, args, extra);

  // ── skill_{company}_{slug} — direct skill execution without discovery round-trip ──
  if (name.startsWith("skill_")) {
    const withoutPrefix = name.slice(6); // e.g. "render_create_a_service"
    const entry = Object.values(getSkillIndex()).find(
      (e) => `${e.workspace_id}_${e.slug.replace(/-/g, "_")}` === withoutPrefix
    );
    if (!entry) return err(`Skill tool not found: ${name}. Call list_skills to see available skills.`);
    return _handleTool("execute_skill", {
      skill:   entry.slug,
      workspace_id: entry.workspace_id,
      inputs:  args,
      watch:   true,
    });
  }

  return err(`Unknown tool: ${name}`);
}

setHandler(_handleTool);

module.exports = { _handleTool };
