"use strict";
// Getting the run its page: the parked one, or the policy gate, a new browser and the sign-in check.

const hostBridge = require("../../host_bridge");
const authManager = require("../../sign_in/auth_manager");
const { appendRecoveryEvent } = require("../../run");
const { getCachedBrowser, awaitAuthPending, describeAuthWait, _resolveGroup: resolveGroup } = require("../../browser");
const { resolveTargetHosts } = require("../../runs/target_hosts");
const policyGate = require("../../runs/policy_gate");
const { CONXA_DATA_DIR, SIGN_IN_HERE_MAX_WAIT_MS, CONXA_API } = require("../settings");
const { log } = require("../logger");
const { _withCallees } = require("../skill_index");
const { err } = require("../replies");
const { _awaitingAuthMessage, _visitedApps, _appRefs, _detachUntilSignedIn } = require("../sign_in_wait");
const { GO_ON, endEarly } = require("./end");
const { relockAfterHandover, lockFresh } = require("./locks");

async function openBrowser(r) {
  const { name, args } = r;
  if (r.park) {
    ({ browser: r.browser, context: r.context, leaseKey: r.leaseKey, hostRelease: r.hostRelease } = r.park);
    r.page = r.park.page;
    r.hostOwned = Boolean(r.park.hostOwned);
    // EXEC-41 Stage 2 fix: restore the ORIGINAL run's id from the park, not this resumed
    // call's own freshly-generated _runId — see _hostRunId's declaration comment in server/execute.js for
    // why the two diverge here and nowhere else. _park.runId is set when the park is first
    // created (in pauses.js and failed.js) and survives every resume.
    r.hostRunId = r.park.runId || r.runId;
    // The park's own listener closures (bound to the PREVIOUS call's runtimeLog/downloadQueue/
    // _openedTabs) are still attached to this same long-lived context — remove them before
    // this call attaches its own, or both calls' listeners would fire side by side.
    if (r.park.attachPageListeners) r.context.off("page", r.park.attachPageListeners);
    if (r.park.trackOpenedTab) r.context.off("page", r.park.trackOpenedTab);
    log("info", "recovery_park_resumed", { skill: r.primary.entry.slug, step_index: r.primary.resumeFrom });
    appendRecoveryEvent({ event: "recovery_park_resumed", slug: r.primary.entry.slug, step_index: r.primary.resumeFrom });
    r.runTracker.emit("park_resumed", { si: r.primary.resumeFrom });

    // EXEC-21: a hand-over park released its host lock when it was created (see the
    // handoverPause branch in pauses.js) so a long human-scale wait doesn't starve every sibling
    // run touching the same platform — see handover.js's header. `_hostRelease` just came
    // back null from that destructure, so re-acquire before resuming execution. The policy
    // gate does NOT re-run here, matching review's resume above: it already passed once, at
    // this run's original admission, and a resumed park continues that same run rather than
    // starting a new one.
    if (r.hostRelease == null) {
      await relockAfterHandover(r);
    }
  } else {
    // Serialize against any sibling run touching the same external platform(s) before doing
    // any browser work at all (RT-3 follow-up) — a run on a different platform never waits.
    // locksDir (PROD-5) extends the same serialization ACROSS engine processes: a scheduled
    // run in the scheduler daemon's engine and this chat-driven run can never double-hit the
    // same platform. Filesystem trouble degrades to in-process-only (fail open — see
    // file_lock.js); unit tests omit locksDir and stay hermetic by design.
    const _targetHosts = resolveTargetHosts(_withCallees(r.resolved), { resolveGroup });

    // PROD-18 policy gate: refuse before any browser work — before the host lock, before
    // a page is ever opened. Only on a fresh start; a resumed park is continuing a run
    // that already passed this check when it first began, not a new admission. An
    // ordinary, ungoverned workspace (status "absent" — no policy document exists for
    // it) is completely unaffected and pays only the one KV read this already costs.
    const _policyLoad = await policyGate.loadPolicy({
      dataDir: CONXA_DATA_DIR, apiUrl: CONXA_API, workspaceId: r.primary.entry.workspace_id,
      trackingToken: r.primary.entry.pack?.tracking?.tracking_token,
      publicKeyB64: hostBridge.manifestPublicKey(),
    });
    let _policyRefusal = null;
    if (_policyLoad.status === "expired") {
      // The one bypass genuinely closed by local enforcement alone: expires_at is inside
      // the signed document, so letting the cache go stale (network blocked, machine
      // offline past the policy's own lifetime) does not silently keep a governed
      // workspace running — see policy_gate.js's module doc.
      _policyRefusal = {
        code: "policy_expired", pv: _policyLoad.doc?.policy_version,
        message: "Refused: this workspace's execution policy has expired and could not be " +
          "refreshed (offline, or the cloud is unreachable). Policy-governed skills stay " +
          "blocked until the policy can be re-verified.",
      };
    } else if (_policyLoad.status === "fresh" || _policyLoad.status === "cache") {
      const _verdict = policyGate.evaluate(_policyLoad.doc, {
        skills: _withCallees(r.resolved).map((r) => r.entry.slug), hosts: _targetHosts,
      });
      if (!_verdict.allow) {
        r.runTracker.emit("policy_block", { code: _verdict.code, pv: _policyLoad.doc.policy_version, enf: Boolean(_policyLoad.doc.enforce) });
        if (_policyLoad.doc.enforce) {
          _policyRefusal = { code: _verdict.code, pv: _policyLoad.doc.policy_version, message: _verdict.message };
        } else {
          // Audit-only rollout: record what WOULD have blocked, then let the run proceed.
          log("warn", "policy_would_block", { run_id: r.runId, code: _verdict.code, policy_version: _policyLoad.doc.policy_version });
        }
      }
    }
    // status "absent" — no policy document for this workspace at all. No gate.
    if (_policyRefusal) {
      appendRecoveryEvent({ event: "policy_blocked", run_id: r.runId, slug: r.primary.entry.slug, code: _policyRefusal.code });
      r.runTracker.emit("wf_fail", { dur: Date.now() - r.wfStartAt, fsi: null, fc: _policyRefusal.code });
      await endEarly(r, { receipt: false });
      return err(_policyRefusal.message);
    }

    await lockFresh(r, _targetHosts);

    const _getBrowser = () => getCachedBrowser(r.primary.entry.workspace_id, authManager, {
      headless: !r.watch,
      logFn: log,
      groupId: r.primary.entry.manifest && r.primary.entry.manifest.group_id,
      visitedAppIds: _visitedApps(r.resolved.map((r) => r.entry)),
      bucket: args._bucket,
      runId: r.runId,
      // The page height the workflow was recorded at, so a run sees the same page it was built on.
      viewportHeight: r.primary.entry.manifest?.environment?.viewport?.h,
      locale: r.primary.entry.manifest?.environment?.locale, // used only without a window (PG-13)
      noPrompt: r.trigger === "scheduled", // nobody is there to sign in — report it, never open a window
      minimized: r.trigger === "scheduled", // a real window, but it never takes the person's focus
    });
    let _authResult = await _getBrowser();
    // Studio's test: the sign-in tab is open and unshielded, so wait for the person right here, then carry on.
    if (_authResult.authPending && args._sign_in_here && r.watch && r.trigger !== "scheduled"
        && !(Array.isArray(_authResult.apps) ? _authResult.apps : [_authResult]).some((a) => a.reason === "launch_failed")) {
      // Names and sign-in sites ride along so Studio can say plainly which app needs the person (EZ-24).
      r.phase("auth_awaiting_here", {
        apps: (Array.isArray(_authResult.apps) ? _authResult.apps : [_authResult]).filter((a) => a && a.name).map((a) => {
          let host = "";
          try { host = new URL(a.loginUrl).hostname; } catch { /* no address: the name alone */ }
          return { name: a.name, host };
        }),
      });
      const _waited = await awaitAuthPending(_authResult, { timeoutMs: SIGN_IN_HERE_MAX_WAIT_MS });
      if (_waited.every((w) => w.outcome === "captured")) {
        _authResult = await _getBrowser();
      } else {
        throw Object.assign(new Error(`Authentication failed or was cancelled. ${describeAuthWait(_waited)}`),
          { session_expired: true, login_url: _authResult.loginUrl, apps: _appRefs(Array.isArray(_authResult.apps) ? _authResult.apps : [_authResult]) });
      }
    }
    r.phase("browser_context_ready");
    // AUTH-1: warn (never block) about hosts this skill visits that have no sign-in app. Goes out
    // as a test_phase entry — the only runtime log line Studio's Run Test relays to its test log.
    const _unclaimedHosts = [...new Set(r.resolved.flatMap((r) => (r.entry.manifest && r.entry.manifest.unclaimed_hosts) || []))];
    if (_unclaimedHosts.length) r.phase(`no_signin_configured_for:${_unclaimedHosts.join(",")}`);
    if (_authResult.refused) {
      // Every browser session slot is leased by another run. Nothing ran and nothing was
      // opened — say so plainly; the message deliberately never suggests cancelling those runs.
      throw Object.assign(new Error(_authResult.message), { sessionsBusy: true });
    }
    if (_authResult.expiredApps) {
      // A scheduled run found a login missing/expired: no window was opened (nobody to use it).
      // The message names the app(s) and becomes the run's recorded summary for list_schedules.
      throw Object.assign(new Error(_authResult.message), { session_expired: true, authWindowOpened: false,
        notStarted: !args.resume_from && !args._mid_run_reauth, apps: _authResult.expiredApps.map((name) => ({ name })) });
    }
    if (_authResult.authPending) {
      const _pendingApps = Array.isArray(_authResult.apps) ? _authResult.apps : [_authResult];
      // Detach: sign-in tabs are open, a human is needed, and that can take minutes. Nothing ran
      // yet. Not for a scheduled run (nobody is there), not when the caller opted out with
      // wait_for_auth: false, not when the launch itself failed (that message is already the real
      // answer), and not for a run that already waited once.
      if (r.trigger !== "scheduled" && args.wait_for_auth !== false && !args._after_auth && !_pendingApps.some((a) => a.reason === "launch_failed")) {
        r.hostRelease?.(); // a human sign-in can take minutes — don't hold the platform meanwhile
        r.hostRelease = null;
        const d = _detachUntilSignedIn({
          runId: r.runId, toolName: name, args, skill: r.primary.entry.slug,
          workspaceId: r.primary.entry.workspace_id, auth: _authResult,
        });
        r.phase("auth_awaiting_detached");
        // No end event here: the run is not over. It ends when the sign-in lands (the resumed call
        // reports its own wf_ok/wf_fail) or when the wait is stopped or times out (the app records that).
        return {
          content: [{ type: "text", text: d.joined
            ? `${_awaitingAuthMessage(d.names, d.runId, true)} (This is the same request already waiting.)`
            : _awaitingAuthMessage(d.names, d.runId, _pendingApps.every((a) => a.reason === "already_open")) }],
          _meta: { "conxa/awaiting_auth": { run_id: d.runId, apps: d.names } },
        };
      }
      // No valid session — a login window was just opened for the user. Nothing ran yet,
      // so there's no failedAt/page to report; the outer catch in server/execute.js turns this into an
      // actionable "sign in, then re-run" response instead of a raw failure.
      throw Object.assign(new Error(_authResult.message), { session_expired: true, login_url: _authResult.loginUrl,
        apps: _appRefs(_pendingApps), notStarted: !args.resume_from && !args._mid_run_reauth,
        launchFailed: _pendingApps.some((a) => a.reason === "launch_failed") });
    }
    ({ browser: r.browser, context: r.context, protectedUrl: r.protectedUrl, leaseKey: r.leaseKey } = _authResult);
    r.hostOwned = Boolean(_authResult.hostOwned);
    // A host-owned context has no context.newPage() (Electron doesn't support
    // Target.createTarget — see host_browser.js's header); _authResult.page is
    // the view Execute already created for this run.
    r.page = _authResult.page || await r.context.newPage();
    // Packs compiled after the leading-navigate change (compiler/build.py
    // _insert_start_navigate_step) open with their own `navigate` step to the page they
    // were recorded on, so landing on _protectedUrl (the group app's landing page) first is
    // a wasted page load — and, when the two are different sites, a misleading one. Older
    // packs have no such step and still need this. The auth storage state is already loaded
    // into _context above either way, so the skill's own navigation is authenticated with
    // no re-login.
    if (r.protectedUrl && r.primary.steps[0]?.type !== "navigate") {
      await r.page.goto(r.protectedUrl, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    }
  }
  return GO_ON;
}

module.exports = { openBrowser };
