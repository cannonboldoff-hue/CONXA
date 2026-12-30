"use strict";
// Running each skill's plan on the page, and telling a login redirect from a step failure.

const { fingerprintName } = require("../../page/accessible_name");
const authManager = require("../../sign_in/auth_manager");
const { runPlan, appendRecoveryEvent, isAuthFailure } = require("../../run");
const { captureReAuth } = require("../../browser");
const pickMemory = require("../../popups/pick_memory");
const popupMemory = require("../../popups/popup_memory");
const stepSkipMemory = require("../../popups/step_skip_memory");
const learnedSteps = require("../../popups/learned_steps");
const appKnowledgeFile = require("../../popups/app_knowledge");
const { CONXA_DATA_DIR, SESSIONS_DIR } = require("../settings");
const { log } = require("../logger");
const { _appRefs } = require("../sign_in_wait");
const { _versionOf } = require("./load_skills");

async function runSkills(r) {
  const { args } = r;
  for (let si = 0; si < r.resolved.length; si++) {
    const { entry, steps, inputs, resumeFrom, dryRun, isResume, callees } = r.resolved[si];
    const startAt = si === 0 ? resumeFrom : 0;
    // Only the primary skill's own resume actually resumes a call chain (see startAt above) —
    // a later skill in an execute_sequence always starts fresh at step 0.
    const isResuming = si === 0 && isResume;
    // Backs a compiled bulk-upload step's {{downloaded_files_dir}} placeholder (see
    // conxa_compile/compiler/upload_binding.py's _BindingState) — resolveUploadPaths already
    // expands a folder into every file inside it, so this run's own isolated download folder
    // just works.
    inputs.downloaded_files_dir = r.downloadsDir;

    try {
      const result = await runPlan(r.page, steps, inputs, startAt, entry.slug, {
        // `step`/`intent`/`destructive` ride along so Build Studio's test card can name each step as it
        // starts (RT-9) — extra fields on a diagnostic log line, ignored by every other reader.
        // `info.path` is the chain of indices down to the step ([9, 0] = first step inside step 9's chosen
        // option). Progress is always reported against the plan's own step (path[0]); a step inside it is
        // marked `inner` so a reader that builds one row per plan step never mistakes it for a plan step.
        onStep:        (i, info) => {
          const path = (info && Array.isArray(info.path) && info.path.length) ? info.path : [i];
          const inner = path.length > 1;
          const top = path[0];
          const s = inner ? (info && info.step) : steps[top];
          r.exec.step = top;
          r.phase(`${inner ? "inner" : "step"}_${top}_${s?.type || "?"}_start`, { step: top, path, step_total: steps.length, intent: s?.intent || null, label: s?.label || null, field: fingerprintName(s?.identity_bundle?.fingerprint || {}) || null, destructive: s?.destructive === true, source_step_key: s?.source_step_key || null });
        },
        onPhase:       r.phase,
        cancelCheck:   r.execCancelled,
        deadlineAt:    r.exec.deadlineAt,
        scheduled:     r.trigger === "scheduled",
        tracker:       r.runTracker,
        downloadQueue: r.downloadQueue,
        dialogQueue: r.dialogQueue,
        structuralFingerprint: entry.manifest && entry.manifest.structural_fingerprint,
        environmentFingerprint: entry.manifest && entry.manifest.environment,
        appKnowledge: appKnowledgeFile.load(entry.skillDir),
        savedPicks: pickMemory.load(CONXA_DATA_DIR, entry.workspace_id, entry.slug, _versionOf(entry)),
        // This computer's own answers first, then the ones published with the workflow.
        popupAnswers: [...popupMemory.load(CONXA_DATA_DIR, entry.workspace_id, entry.slug, _versionOf(entry)), ...((entry.manifest || {}).popup_answers || [])],
        stepSkips: [...stepSkipMemory.load(CONXA_DATA_DIR, entry.workspace_id, entry.slug, _versionOf(entry)), ...((entry.manifest || {}).skippable_steps || [])],
        // What a person did by hand on an earlier run, and where to keep what they do on this one.
        learned: learnedSteps.usable([...learnedSteps.load(CONXA_DATA_DIR, entry.workspace_id, entry.slug, _versionOf(entry)), ...((entry.manifest || {}).learned_steps || [])]),
        // Only when the app gave the recorder: a test never passes on something a person did by hand.
        keepLearned: !process.env.CONXA_RECORDER_BRIDGE ? null : (seen) => learnedSteps.savePending(CONXA_DATA_DIR, entry.workspace_id, entry.slug, { ...seen, version: _versionOf(entry) }),
        watch: r.watch,
        runId: r.runId,
        hostOwned: r.hostOwned,
        hostRunId: r.hostRunId,
        dataDir: CONXA_DATA_DIR,
        dryRun,
        isResume: isResuming,
        context: r.context, // EXEC-21: handover needs the browser context to arm its banner
        guard: r.guardPause ? { pause: true, released: r.guardRelease, skip: r.guardSkip } : undefined, // RT-9
        stopBefore: si === 0 ? r.stopBefore : undefined,
        resumeLoop: isResuming && r.park ? r.park.loopCursor : undefined, // a guard pause inside a loop body
        callees, // call_workflow: the workflows this skill calls, already loaded and checked
        // EXEC-49 P5: an unrecorded question popup may be put to the caller (an MCP client with agent
        // recovery on, or Build Studio's test with "let AI answer" on); never to a scheduled run.
        answerPopups: (args.answer_popups === true || r.effAgentEnabled) && r.trigger !== "scheduled",
        // Engine v2 C4: an agent_span needs an agent to answer; a scheduled run has none, so the step fails closed.
        agentSpans: r.trigger !== "scheduled",
      });
      r.totalRecovered += (result && result.recoveredSteps) ? result.recoveredSteps : 0;
      if (result && result.outputs) Object.assign(r.outputs, result.outputs);
      if (result && Array.isArray(result.skippedByInput)) r.skippedByInput.push(...result.skippedByInput);
      if (result && Array.isArray(result.warnings)) {
        for (const w of result.warnings) if (!r.allWarnings.includes(w)) r.allWarnings.push(w);
      }
      if (result && result.proof) {
        r.proofSteps.push(...result.proof.steps.map((p) => ({ ...p, skill: entry.slug })));
        for (const n of result.proof.notes) if (!r.proofNotes.includes(n)) r.proofNotes.push(n);
        if (result.proof.items) {
          r.proofItems.push(...result.proof.items.map((r) => ({ ...r, skill: entry.slug })));
          r.partly = r.partly || !!result.proof.partly;
          r.nothingProven = r.nothingProven || !!result.proof.nothingProven;
        }
      }
      if (result && Array.isArray(result.dryRunSkipped) && result.dryRunSkipped.length) {
        r.dryRunSkipped.push(...result.dryRunSkipped.map(s => ({ ...s, slug: entry.slug })));
      }
      // Times the LAST step, which onStep's start-only markers can never do on their own —
      // and localizes where post-loop teardown (below) begins.
      r.phase(`steps_complete:${steps.length}`);
    } catch (runErr) {
      // Auth-failure handling: detect a login redirect and fail immediately, naming the
      // app whose session died. For an app with no learned auth definition, authentication
      // stays pre-flight only — no re-auth window opens here; the next execute_skill call's
      // normal pre-flight gate (getGroupAuthContext) re-validates it and opens a window then.
      // An app WITH a learned definition (P0: Application Authentication Recording) instead
      // gets auto-retried right below (see the session_expired handler's hasAuthDefinition
      // branch) — the confidence that let mid-run auto-login be trusted at all is exactly what
      // was missing when this was written pre-flight-only; see captureReAuth's own comment.
      const failedStep = runErr.failedAt ?? null;
      // Multi-tab: check auth on the tab the step actually failed on, not always the
      // initial tab — a login redirect in a second tab would otherwise go undetected.
      const _failedPage = runErr.failedPage || r.page;
      if (failedStep !== null && (runErr.signInPopup || await isAuthFailure(_failedPage, steps, runErr.failedStep || null))) {
        // The page that actually bounced to a login screen is the right host to resolve
        // the dead app from — for a group pack, entry.manifest.target_url is the START
        // app, which is wrong when a SIBLING app's session is the one that died (see
        // CLAUDE.md group-auth notes / captureReAuth's host-matching fallback chain).
        const loginUrl = _failedPage.url() || entry.manifest?.target_url;
        appendRecoveryEvent({ event: "auth_failure_detected", slug: entry.slug, step_index: failedStep });
        const refreshResult = await captureReAuth(entry.workspace_id, loginUrl, authManager, SESSIONS_DIR, log, {
          groupId: entry.manifest && entry.manifest.group_id,
          // A popup names no app by itself: only the app this very page belongs to may give the login address.
          fallbackUrl: runErr.signInPopup ? null : entry.manifest?.target_url,
          bucket: args._bucket,
        });
        // captureReAuth couldn't tie the failing page to any app this group actually
        // manages a saved session for — the login redirect isn't a tracked session dying
        // (see its comment). Don't dress up an unrelated step failure as a session expiry
        // for a made-up app; fall through to the real error below instead.
        if (refreshResult.unresolved) runErr.authHostNote = refreshResult.note;
        // A sign-in popup of an app whose login address is not known: stop and name the popup, never guess an address.
        if (!refreshResult.unresolved && !(runErr.signInPopup && !(refreshResult.appId && refreshResult.loginUrl))) {
          throw Object.assign(
            new Error(refreshResult.message),
            {
              session_expired: true,
              apps: _appRefs([{ id: refreshResult.appId, name: refreshResult.appName }]),
              login_url: refreshResult.loginUrl || loginUrl,
              failedAt: Number.isInteger(runErr.planStep) ? runErr.planStep : failedStep,
              signInPopup: runErr.signInPopup === true,
              mayHaveActed: runErr.actionMayHaveTakenEffect === true,
              fromEntry: entry,
              // No window was opened for this failure (see captureReAuth) — the shared
              // session_expired handler below must not tell the user "once signed in", since
              // nothing has prompted them to sign in yet at this point.
              authWindowOpened: false,
              // P0: Application Authentication Recording — whether the app that died has a
              // learned auth definition, which is what lets the session_expired handler
              // below auto-retry this run instead of only telling the person to call
              // execute_skill again by hand.
              hasAuthDefinition: Boolean(refreshResult.hasAuthDefinition),
              summary: refreshResult.summary,
            }
          );
        }
      }
      runErr.fromEntry = entry;
      // A login wall on a site no group app covers (refreshResult.unresolved above): keep the
      // real step failure, but add where the fix is instead of leaving a bare selector error.
      if (runErr.authHostNote) runErr.message = `${runErr.message} ${runErr.authHostNote}`;
      throw runErr;
    }
  }
}

module.exports = { runSkills };
