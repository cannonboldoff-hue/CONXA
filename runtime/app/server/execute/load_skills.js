"use strict";
// Loading each asked skill before anything runs: integrity, steps hash, versions, inputs, overrides and called workflows.

const path = require("path");
const fs = require("fs");
const { createHash } = require("crypto");
const semver = require("../../host_bridge").hostRequire("semver");
const planGate = require("../../runs/plan_gate");
const { inputsFailingPattern } = require("../../interpolate");
const skillLoader = require("../../packs/skill_loader");
const sync = require("../../sync");
const { enrichStepsWithRecovery, applyStepOverrides, appendRecoveryEvent, declaredOutputNames } = require("../../run");
const callWorkflow = require("../../runs/call_workflow");
const { parkKey } = require("../../recovery/recovery_park");
// Per-skill round state for agent-mediated recovery (round count + the stagnation
// cap) plus the candidate_index nomination maps published by each digest. Every
// round is armed; there is no tier escalation. See recovery_stage.js.
const recoveryStage = require("../../recovery/recovery_stage");
const { SKILL_PACKS_DIR, CACHE_DIR, RUNTIME_VERSION, IS_LOCAL_DEV_RUNTIME, APP_CAPABILITIES, _effectiveRecoveryTier } = require("../settings");
const { log, _redact } = require("../logger");
const { getSkillIndex, setSkillIndex, _resolveSkill, _readDeclaredInputs, _loadSkillSteps } = require("../skill_index");
const { _stepsRun, _discardPark } = require("../parks");
const { err } = require("../replies");
const { GO_ON } = require("./end");

const _versionOf = (entry) => String(((entry && entry.manifest) || {}).version || ""); // answers kept for one version are never used in another

// PG-35's refusal for a paused run. Apart, so loading itself stays without an await: nothing else runs between the cap check and the admission.
async function _endChanged(_stageKey) {
  await _discardPark(_stageKey, "steps_changed");
  return err("This workflow changed while it was waiting, so it ended there. Some steps may already be done, so check the app before you run it again.");
}

function loadSkills(r) {
  const { args } = r;
  // Resolve all skills (fail fast)
  r.resolved = [];
  r.overrideAppliedCount = 0;
  for (const run of r.runs) {
    let entry = _resolveSkill(String(run.skill || ""), run.workspace_id ? String(run.workspace_id) : null);
    if (!entry) return err(`Skill not found: ${run.skill}. Call list_skills.`);
    if (planGate.endedFor(SKILL_PACKS_DIR, entry.workspace_id)) return err(planGate.ENDED_MESSAGE);

    // Integrity gate — re-read manifest from disk first. Studio restages the
    // pack into the same `current` junction while this process stays alive;
    // the in-memory skillIndex checksums would otherwise be stale.
    try {
      entry = skillLoader.ensureSkillIntegrity(SKILL_PACKS_DIR, getSkillIndex(), entry.workspace_id, entry.slug);
    } catch (integrityErr) {
      // Real mismatch (or missing files) — cloud re-sync is the last resort.
      sync.syncSkillPacks(SKILL_PACKS_DIR, { timeoutMs: 4000, log: (m) => log("info", m) })
        .then(() => { setSkillIndex(skillLoader.loadSkillRegistry(SKILL_PACKS_DIR, CACHE_DIR)); })
        .catch(() => {});
      return err(`Skill integrity check failed: ${integrityErr.message}. A background re-sync has been triggered — please retry in a moment.`);
    }

    const execPath = path.join(entry.skillDir, "execution.json");
    let execBytes = null; // read once: what is compared here is what runs
    try { execBytes = fs.readFileSync(execPath); } catch (_) { /* reported below as damaged files */ }
    const stepsSha = execBytes && createHash("sha256").update(execBytes).digest("hex");
    const _stageKey = parkKey(entry.workspace_id || "", entry.slug || "");
    // `resume_from: 0` is a legitimate resume (the failed step was the very first one) and must
    // stay distinguishable from "no resume_from given" (a fresh run) — both normalize to index 0,
    // so track explicitness separately rather than testing `resumeFrom > 0` downstream.
    const isResume = Number.isInteger(run.resume_from) && run.resume_from >= 0;
    // PG-35: the sync above (or one in another process) may have installed a newer version than the caller judged,
    // or than the paused run was given. The app reads these sentences (computer_runtime.py::_changed).
    const pausedSha = isResume ? _stepsRun.get(_stageKey) : undefined;
    if ((run._steps_sha && run._steps_sha !== stepsSha) || (pausedSha && pausedSha !== stepsSha)) {
      if (!isResume && !args._mid_run_reauth) return err("This workflow changed since it was checked. Nothing was run.");
      return _endChanged(_stageKey);
    }

    // Runtime compatibility
    const required = entry.manifest.required_runtime || ">=0.0.0";
    if (!IS_LOCAL_DEV_RUNTIME && !semver.satisfies(RUNTIME_VERSION, required))
      return err(`Skill ${run.skill} requires runtime ${required}, installed: ${RUNTIME_VERSION}. Please update the Conxa runtime.`);

    // required_runtime above compares the HOST exe's version, which says nothing about this app layer.
    // A pack that uses an engine feature added later lists it in required_capabilities (see this
    // layer's version.json); an engine without it refuses here instead of running the step wrong.
    const missingCaps = (Array.isArray(entry.manifest.required_capabilities) ? entry.manifest.required_capabilities : [])
      .filter((c) => APP_CAPABILITIES && !APP_CAPABILITIES.has(c));
    if (missingCaps.length) {
      return err(`Skill ${run.skill} needs a newer Conxa engine (${missingCaps.join(", ")}). Conxa updates itself — try again after the next start.`);
    }

    // Required-input gate (audit finding C2): interpolate() silently substitutes "" for a
    // missing/mis-typed input, so a required field the caller forgot would fail silently
    // deep inside a step instead of here, with a clear message. Declared defaults (H2) fill
    // in first so a default-satisfied required field is never reported missing.
    const declaredInputs = _readDeclaredInputs(entry);
    const providedInputs = (run.inputs && typeof run.inputs === "object") ? run.inputs : {};
    const effectiveInputs = {};
    for (const f of declaredInputs) {
      if (f && f.name && f.default !== undefined && f.default !== null && f.default !== "") {
        effectiveInputs[f.name] = f.default;
      }
    }
    Object.assign(effectiveInputs, providedInputs);
    const missingInputs = (entry.manifest.inputs_required || []).filter((n) => {
      const v = effectiveInputs[n];
      return v === undefined || v === null || String(v).trim() === "";
    });
    if (missingInputs.length) {
      return err(`This workflow needs: ${missingInputs.join(", ")}. Fill them in and run it again.`);
    }
    const badPattern = inputsFailingPattern(declaredInputs, effectiveInputs);
    if (badPattern.length) {
      return err(`Skill ${run.skill}: the value given for ${badPattern.join(", ")} is not in the expected format. Call get_skill_inputs to see the format.`);
    }
    run.inputs = effectiveInputs;
    _redact.noteSecrets(effectiveInputs); // their values never reach a log line

    const recPath  = path.join(entry.skillDir, "recovery.json");
    let rawExec, rawRec;
    try {
      // The compiler always writes a bare JSON array (skill_package_builder_output.py) —
      // no object wrapper, no execution_plan key. A missing or unparseable file here used to
      // become an EMPTY step array, which then ran and reported "Done." having done nothing —
      // the single most misleading outcome this tool can produce. Fail loudly instead.
      if (!execBytes) throw new Error("execution.json is missing from this skill's files");
      rawExec = JSON.parse(execBytes.toString("utf8"));
      if (!Array.isArray(rawExec)) throw new Error("execution.json is not the expected step-list shape");
      rawRec = fs.existsSync(recPath) ? JSON.parse(fs.readFileSync(recPath, "utf8")) : null;
    } catch (e) {
      return err(`Skill ${run.skill}'s files are damaged (${e.message}) — sync or republish this skill.`);
    }
    const enriched = enrichStepsWithRecovery(rawExec, rawRec);
    // Apply agent-recovery selector overrides (Tier 3/4 closing edge). Only honoured when
    // agent recovery is enabled (ceiling ≥ 3) — in a deterministic Studio test (ceiling 2)
    // a stray override must not silently rewrite the pack under test.
    // candidate_index nominations resolve against the ranked digest map published by the
    // most recent Tier 3/4 failure response for this skill; an unknown/stale index is
    // reported and skipped (the step then fails into a fresh digest next round).
    // PROD-3 "Strict Mode": THIS skill's own manifest ceiling, never looser than the host's.
    const { agentRecoveryEnabled: _entryAgentEnabled } = _effectiveRecoveryTier(entry.manifest);
    const _resolveCandidateIndex = (stepIdx, candIdx) => {
      const map = _entryAgentEnabled ? recoveryStage.getCandidateMap(_stageKey) : null;
      const hit = map && map[String(candIdx)];
      if (!hit || typeof hit.selector !== "string") {
        appendRecoveryEvent({ event: "agent_override_rejected", slug: entry.slug,
          step_index: stepIdx, reason: "stale-candidate-index" });
        return null;
      }
      return hit.selector;
    };
    const steps = _entryAgentEnabled
      ? applyStepOverrides(enriched, run.step_overrides, { resolveCandidateIndex: _resolveCandidateIndex })
      : enriched;
    // call_workflow: load and check every workflow this one calls BEFORE anything runs (installed,
    // intact, the pinned version, no cycle, matching inputs), so a bad call is a clear refusal here.
    const _calls = callWorkflow.loadCallees({ entry, steps }, {
      resolveSkill: _resolveSkill,
      ensureIntegrity: (e) => {
        const checked = skillLoader.ensureSkillIntegrity(SKILL_PACKS_DIR, getSkillIndex(), e.workspace_id, e.slug);
        const lacking = (Array.isArray(checked.manifest.required_capabilities) ? checked.manifest.required_capabilities : [])
          .filter((c) => APP_CAPABILITIES && !APP_CAPABILITIES.has(c));
        if (lacking.length) throw new Error(`it needs a newer Conxa engine (${lacking.join(", ")})`);
        return checked;
      },
      loadSteps: _loadSkillSteps,
      declaredInputs: _readDeclaredInputs,
      declaredOutputNames,
    });
    if (_calls.error) return err(`Skill ${run.skill}: ${_calls.error}`);
    const overrideCount = _entryAgentEnabled && run.step_overrides && typeof run.step_overrides === "object"
      ? Object.keys(run.step_overrides).length : 0;
    if (overrideCount) {
      appendRecoveryEvent({ event: "agent_override_applied", slug: entry.slug, count: overrideCount });
      r.overrideAppliedCount += overrideCount;
    }

    r.resolved.push({
      entry,
      steps,
      inputs:     (run.inputs && typeof run.inputs === "object") ? run.inputs : {},
      resumeFrom: isResume ? run.resume_from : 0,
      isResume,
      stepsSha,
      // Popup-decision answers keyed by step index ({choice}), parallel to step_overrides above but
      // never run through applyStepOverrides — a popup answer carries no selector for
      // applyStepOverrides to inject.
      reviewResults: (run.review_results && typeof run.review_results === "object") ? run.review_results : {},
      // Engine v2 C4: the agent's next action for an agent_span step, keyed by step index.
      spanActions: (run.span_actions && typeof run.span_actions === "object") ? run.span_actions : {},
      dryRun: run.dry_run === true,
      callees: _calls.callees,
      calleeEntries: _calls.entries,
    });
  }
  return GO_ON;
}

module.exports = { loadSkills, _versionOf };
