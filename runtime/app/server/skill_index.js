"use strict";
// The installed skills: the index (only this module replaces it), finding one by name, and reading its files.

const path = require("path");
const fs = require("fs");
const skillLoader = require("../packs/skill_loader");
const { enrichStepsWithRecovery, declaredOutputNames, flattenAnswer } = require("../run");
const { SKILL_PACKS_DIR, CACHE_DIR } = require("./settings");
const { log } = require("./logger");

// ─── 7. Skill index ───────────────────────────────────────────────────────────
let skillIndex = {};

function loadSkillIndexFromCache() {
try {
  skillIndex = skillLoader.loadSkillRegistryFromCache(SKILL_PACKS_DIR, CACHE_DIR);
  log("info", "skill_index_loaded", { count: Object.keys(skillIndex).length });
} catch (e) {
  log("warn", "skill_index_load_failed", { error: e.message });
}
}

function getSkillIndex() { return skillIndex; }
function setSkillIndex(index) { skillIndex = index; }

// Reads a skill's declared input fields (inputs.json, falling back to legacy input.json).
// Shared by the tool-definition builder, get_skill_inputs, and the execute_skill input gate
// so all three agree on the same declared schema.
function _readDeclaredInputs(entry) {
  const inputsPath = path.join(entry.skillDir, "inputs.json");
  const legacyPath = path.join(entry.skillDir, "input.json");
  try {
    const src = fs.existsSync(inputsPath) ? inputsPath : (fs.existsSync(legacyPath) ? legacyPath : null);
    if (src) {
      const raw = JSON.parse(fs.readFileSync(src, "utf8"));
      if (Array.isArray(raw.inputs)) return raw.inputs;
    }
  } catch (_) {}
  return [];
}

// What a paused run has produced so far: every extract / agent-span answer output that holds a value,
// and every file it downloaded.
function _producedInputs(primary) {
  const out = {};
  for (const n of declaredOutputNames(primary.steps || [], true)) {
    if (primary.inputs && primary.inputs[n] !== undefined) {
      out[n] = primary.inputs[n];
      Object.assign(out, flattenAnswer(n, primary.inputs[n]));
    }
  }
  // Files downloaded before the pause: a later upload step reads them (handlers/files.js download_observed).
  for (const [k, v] of Object.entries(primary.inputs || {})) {
    if (/^downloaded_file(_\d+)?(_dir)?$/.test(k) || k === "__downloadCount" || k === "__by_hand") out[k] = v; // by hand: see run/by_hand.js::byHandNow
  }
  return out;
}

// A skill's runnable steps: execution.json with its recovery hints folded in. Shared by a run's own
// skill and by every workflow it calls (call_workflow.js), so both are read the same way.
function _loadSkillSteps(entry) {
  const execPath = path.join(entry.skillDir, "execution.json");
  const recPath = path.join(entry.skillDir, "recovery.json");
  if (!fs.existsSync(execPath)) throw new Error("execution.json is missing from this skill's files");
  const rawExec = JSON.parse(fs.readFileSync(execPath, "utf8"));
  if (!Array.isArray(rawExec)) throw new Error("execution.json is not the expected step-list shape");
  const rawRec = fs.existsSync(recPath) ? JSON.parse(fs.readFileSync(recPath, "utf8")) : null;
  return enrichStepsWithRecovery(rawExec, rawRec);
}

// Every skill a run touches: the ones asked for plus the ones they call. The platform lock and the
// execution policy must see all of them -- a called workflow reaches its own host.
function _withCallees(resolved) {
  return resolved.flatMap((r) => [r, ...(r.calleeEntries || []).map((entry) => ({ entry }))]);
}

function _skillOutputNames(entry) {
  try {
    const steps = JSON.parse(fs.readFileSync(path.join(entry.skillDir, "execution.json"), "utf8"));
    return Array.isArray(steps) ? declaredOutputNames(steps) : [];
  } catch (_) { return []; }
}

// A pack built or restaged while this process is alive (Build Studio keeps one runtime for a whole session) is not in
// the index read at start-up. Re-read it from disk, at most once every 2 s so a typo'd skill name cannot make every
// call scan the packs folder.
let _indexRescanAt = 0;
function _refreshSkillIndex() {
  const now = Date.now();
  if (now - _indexRescanAt < 2000) return false;
  _indexRescanAt = now;
  try {
    const fresh = skillLoader.loadSkillRegistry(SKILL_PACKS_DIR, CACHE_DIR);
    skillIndex = fresh;
    log("info", "skill_index_rescanned", { count: Object.keys(fresh).length });
    return true;
  } catch (e) {
    log("warn", "skill_index_rescan_failed", { error: e.message });
    return false;
  }
}

// ─── Resolve skill from index ─────────────────────────────────────────────────
function _resolveSkill(skillSlug, workspace_id) {
  const hit = _resolveSkillInIndex(skillSlug, workspace_id);
  if (hit || !skillSlug) return hit;
  return _refreshSkillIndex() ? _resolveSkillInIndex(skillSlug, workspace_id) : null;
}

// Does `normalSlug` (dashes made underscores) name skill `v`? Its slug, or its own tool name
// (skill_<workspace>_<slug>, see _skillToolDefinitions) with or without "skill_": agents pass either.
function _namesSkill(v, normalSlug) {
  const n = v.slug.replace(/-/g, "_");
  const ws = String(v.workspace_id || "").replace(/-/g, "_");
  return normalSlug === n || normalSlug === `${ws}_${n}` || normalSlug === `skill_${ws}_${n}`;
}

function _resolveSkillInIndex(skillSlug, workspace_id) {
  if (!skillSlug) return null;
  const normalSlug = skillSlug.replace(/-/g, "_");

  // Exact match
  if (workspace_id) {
    const entry = skillIndex[`${workspace_id}:${skillSlug}`];
    if (entry) return entry;
    // Try underscore/dash normalization
    for (const v of Object.values(skillIndex)) {
      if (v.workspace_id === workspace_id && _namesSkill(v, normalSlug)) return v;
    }
    // A workspace_id was given but nothing in it matches — do NOT fall through to a slug-only
    // search across every other workspace below. Running a same-named skill from the wrong
    // workspace is worse than a clean "not found" (wrong company's pack.json, wrong sync
    // token, wrong tracking target).
    return null;
  }

  // Slug-only match across all workspaces
  for (const v of Object.values(skillIndex)) {
    if (v.slug === skillSlug || _namesSkill(v, normalSlug)) return v;
  }
  return null;
}

module.exports = { loadSkillIndexFromCache, getSkillIndex, setSkillIndex, _readDeclaredInputs, _producedInputs, _loadSkillSteps, _withCallees, _skillOutputNames, _refreshSkillIndex, _resolveSkill };
