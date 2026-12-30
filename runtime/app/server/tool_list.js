"use strict";
// What tools/list answers: the core tools plus one tool per installed skill.

const { getSkillIndex, _readDeclaredInputs, _skillOutputNames } = require("./skill_index");

// ─── Skill-specific tool definitions (generated from loaded skill index) ─────
// One tool per installed skill so Claude can match intent directly without
// a discovery round-trip. Tool names: skill_{company}_{slug_underscored}.
function _skillToolDefinitions() {
  const tools = [];
  for (const entry of Object.values(getSkillIndex())) {
    const inputFields = _readDeclaredInputs(entry);

    const properties = {};
    const required = [];
    for (const f of inputFields) {
      const prop = { type: f.type || "string", description: f.description || f.name };
      // A select input's declared choices reach the agent as an enum so it can't pass an
      // out-of-range value that nothing would otherwise reject until execution (audit H-6).
      if (Array.isArray(f.enum) && f.enum.length) prop.enum = f.enum;
      // A multiselect (checkbox-group) input declares `type: "array"` with an enum'd `items`
      // instead of a top-level enum — see skill_package_builder_saved_skill.py's
      // _normalize_saved_skill_inputs. Forward it the same way so the agent knows the value must
      // be a list of these exact strings, not a single one.
      if (f.items) prop.items = f.items;
      if (f.pattern) prop.pattern = f.pattern;
      // A date input is sent in a normal date form and converted at run time into the format the
      // target application itself accepted (handlers/date_pick.js date_pick) — tell the agent which form.
      if (f.format === "date") {
        prop.format = "date";
        prop.description = `${prop.description} (date, e.g. 2026-09-25)`;
      }
      properties[f.name] = prop;
      // A field with a default is effectively optional to the calling agent — the execute
      // gate in server/execute/load_skills.js fills it in from f.default when omitted, so don't advertise it as
      // mandatory (audit H-6). Same for a field the editor explicitly marked optional.
      const hasDefault = f.default !== undefined && f.default !== null && String(f.default).trim() !== "";
      if (!hasDefault && !f.optional) required.push(f.name);
    }

    const needsStr = required.length ? ` Needs: ${required.join(", ")}.` : "";
    const tool = {
      name: `skill_${entry.workspace_id}_${entry.slug.replace(/-/g, "_")}`,
      description: `Conxa: ${entry.manifest.name || entry.slug} on ${entry.workspace_id}. ${entry.manifest.description || ""}${needsStr} Runs one record per call; for a list/spreadsheet, call once per row.`,
      inputSchema: { type: "object", properties, required },
    };
    // Only a skill that reads values declares an output shape: the SDK demands structuredContent on
    // every successful result of a tool that has one (see the CallTool handler), so the rest keep none.
    const outNames = _skillOutputNames(entry);
    if (outNames.length) {
      tool.outputSchema = {
        type: "object",
        properties: { outputs: { type: "object", properties: Object.fromEntries(outNames.map((n) => [n, {}])) } },
      };
    }
    tools.push(tool);
  }
  return tools;
}

// ─── Tool definitions ─────────────────────────────────────────────────────────
// Static core-tool definitions live in tool_defs.js; skill-specific tools are
// generated per-install from the loaded skill index (server/skill_index.js).
function _toolDefinitions() {
  return [...require("./tool_defs").CORE_TOOL_DEFS, ..._skillToolDefinitions()];
}

module.exports = { _skillToolDefinitions, _toolDefinitions };
