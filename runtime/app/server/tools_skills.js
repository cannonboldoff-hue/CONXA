"use strict";
// The tools that describe installed skills: list_skills and get_skill_inputs.

const path = require("path");
const fs = require("fs");
const accessRefused = require("../sign_in/access_refused");
const appKnowledgeFile = require("../popups/app_knowledge");
const { SKILL_PACKS_DIR } = require("./settings");
const { log } = require("./logger");
const { getSkillIndex, _refreshSkillIndex, _resolveSkill } = require("./skill_index");
const { text, err } = require("./replies");

// ─── Sync status per workspace ──────────────────────────────────────────────────
function _syncStatus(pack) {
  if (!pack.last_synced) return "unknown";
  return (Date.now() - new Date(pack.last_synced).getTime()) < 3600000 ? "current" : "stale";
}

// ── list_skills ──────────────────────────────────────────────────────────────
async function listSkills(args) {
    // A release made since the engine started is picked up here, so an open app shows it without a restart.
    // Cheap to repeat: sync rests for five minutes after each success (BUG-027).
    try {
      await require("../sync").syncSkillPacks(SKILL_PACKS_DIR, { timeoutMs: 4000, log: (m) => log("info", m) });
    } catch (_) { /* offline or slow: list what is already here */ }
    _refreshSkillIndex();
    const filterWorkspace = args.workspace_id ? String(args.workspace_id) : null;
    const skills = Object.values(getSkillIndex())
      .filter(s => !filterWorkspace || s.workspace_id === filterWorkspace)
      .map(s => ({
        skill:           s.slug,
        workspace_id:         s.workspace_id,
        name:            s.manifest.name || s.slug,
        description:     s.manifest.description || "",
        inputs_required: s.manifest.inputs_required || [],
        sync_status:     _syncStatus(s.pack),
        version:         s.manifest.version || "1.0.0",
        app:             appKnowledgeFile.appOfManifest(s.manifest) || null, // the web app it works in
      }));
    // A workspace whose key was refused may list no skills at all, so this does not hang off a skill.
    const refused = accessRefused.refusedWorkspaces().some((w) => !filterWorkspace || w === filterWorkspace);
    const notice = [refused ? accessRefused.REFUSED_MESSAGE : null, signIn].filter(Boolean).join(" ");
    return text(JSON.stringify({ skills, total: skills.length, ...(notice ? { notice } : {}) }));
}

// ── get_skill_inputs ─────────────────────────────────────────────────────────
async function getSkillInputs(args) {
    const entry = _resolveSkill(String(args.skill || ""), args.workspace_id ? String(args.workspace_id) : null);
    if (!entry) return err(`Skill not found: ${args.skill}. Call list_skills first.`);
    const inputsPath = path.join(entry.skillDir, "inputs.json");
    // Fall back to legacy input.json
    const legacyPath = path.join(entry.skillDir, "input.json");
    const schema = fs.existsSync(inputsPath)
      ? JSON.parse(fs.readFileSync(inputsPath, "utf8"))
      : (fs.existsSync(legacyPath) ? JSON.parse(fs.readFileSync(legacyPath, "utf8")) : {});
    return text(JSON.stringify(schema));
}

module.exports = { listSkills, getSkillInputs };
