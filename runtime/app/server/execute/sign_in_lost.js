"use strict";
// A sign-in that is missing or ran out: park and wait on the page, start over, or say how to sign in again.

const pageScripts = require("../../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../../page/page_eval");
const loginSignals = require("../../sign_in/login_signals");
const authManager = require("../../sign_in/auth_manager");
const { isAuthFailure, addressHoldsTheStep } = require("../../run");
const { saveReAuthState } = require("../../browser");
const _getParkedRecovery    = require("../../recovery/recovery_park").getParked;
const _setParkedRecovery    = require("../../recovery/recovery_park").setParked;
const runRegistry = require("../../runs/run_registry");
const proofMod = require("../../proof/proof");

// EXEC-21 (hand-over shape): the human sibling of the agent span, same reasoning for staying
// its own module — a hand-over is a planned pause, not a failure, and must never touch
// recovery_stage.js's escalation state or retry_budget.js's map. See handover.js's header for
// why its park differs from the span's (host lock released, no fixed TTL, no closeExtraTabs).
const handoverMod = require("../../runs/handover");
const HANDOVER_PARK_TTL_MS = handoverMod.HANDOVER_PARK_TTL_MS;
const { SIGN_IN_HERE_MAX_WAIT_MS } = require("../settings");
const { log } = require("../logger");
const { _discardPark } = require("../parks");
const { _handleTool } = require("../reenter");
const { err } = require("../replies");
const { GO_ON, closeDown, parkPage } = require("./end");

async function signInLost(r, runErr) {
  const { name, args, extra } = r;
  // Session expiry is a distinct condition, not a selector/DOM failure — no screenshot,
  // no recovery payload, just a clear instruction to sign in and re-run. Handled here
  // rather than in _buildFailureResponse because the pre-run auth-pending case (session
  // expired before any step ran) never has a `page` to build a response around.
  const _harmless = (s) => !!s && proofMod.safeToRepeat(s) && s.consequence_unknown !== true
    && !["send", "delete"].includes(proofMod.effectKind(s));
  // With every step inside it. What a called workflow or an agent did is not known here, so it counts as harm.
  const _inside = (s) => [s.body, s.steps, s.options, s.states].filter(Array.isArray).flat().filter(Boolean);
  const _harmlessAll = (s) => _harmless(s) && !["call_workflow", "agent_span"].includes(s.type) && s.role !== "consequential" && _inside(s).every(_harmlessAll);
  // Watched, in the person's own panel, and starting over is not safe (something earlier changed a thing) but
  // nothing earlier was irreversible (spec O-9): keep the page, let the person sign in again on it, then carry
  // on at the step that met the login wall. Same park as a hand-over; only the resume differs.
  const _siFailedPage = runErr.failedPage || r.page;
  const _siStep = typeof runErr.failedAt === "number" ? r.primary.steps[runErr.failedAt] : null;
  // A scheduled run is in a real (visible, minimized) window like any other run, so it parks the same way and
  // waits up to the 12-hour cap for a person; only a hidden page cannot be parked.
  // The sign-in page met again at the step the person just signed in for (wrong password, a site that never lets
  // them in) fails the run: waiting again could loop for ever.
  // A list row never parks or starts over for a sign-in: it reports it, so the list stops and names it (MD-13).
  // A step that cannot be undone and may already have been pressed is never done again, by resuming or by restarting.
  // A repeated or conditional step may have done some of its own steps before it stopped.
  const _onceOnly = !!_siStep && (!!runErr.mayHaveActed || _inside(_siStep).length > 0 || _siStep.type === "call_workflow") && !_harmlessAll(_siStep);
  // A sign-in popup: the page goes to the app's own login page, and later back to its address, so only when that
  // address is all the step needs. Once per run, and never with nobody there. Steps before it are not repeated.
  const _popup = runErr.signInPopup === true;
  const _returnTo = _popup && _siFailedPage ? _siFailedPage.url() : null;
  if (runErr.session_expired && runErr.authWindowOpened === false && (r.hostOwned || r.watch) && r.trigger !== "list"
      && !(args._si_resumed && (_popup || runErr.failedAt === args.resume_from)) && !_onceOnly
      && r.resolved.length === 1 && _siStep && !_siStep.body && !_siStep.options && !_siStep.steps
      && _siFailedPage === r.page && !(typeof _siFailedPage.isClosed === "function" && _siFailedPage.isClosed())
      && (_popup || r.primary.steps.slice(0, runErr.failedAt).every((s) => !!s && s.destructive !== true && s.consequence_unknown !== true
        && !["send", "delete"].includes(proofMod.effectKind(s))))
      && !r.primary.inputs.__by_hand
      && (!_popup || (r.trigger !== "scheduled" && addressHoldsTheStep(r.primary.steps, runErr.failedAt, _siFailedPage, r.primary.inputs)
        && await _siFailedPage.goto(runErr.login_url, { waitUntil: "domcontentloaded" }).then(() => true, () => false)))) {
    const _appName = (runErr.apps && runErr.apps[0] && (runErr.apps[0].name || runErr.apps[0].id)) || "your";
    const _askStep = { type: "handover", waitFor: "sign_in", message: `${_appName === "your" ? "Your" : _appName + "'s"} sign-in ran out. Sign in on this page and the run carries on by itself (or click Done).` };
    // The person finishing the sign-in is seen without a click on Done: the page has left the sign-in wall for a
    // real page that is not asking for a code.
    const _parkedUrl = _siFailedPage.url();
    const _signedInNow = async () => {
      const u = _siFailedPage.url();
      if (!/^https?:/i.test(u) || u === _parkedUrl) return false;
      if (_popup && (u === runErr.login_url || new URL(u).host !== new URL(_returnTo).host)) return false; // still on the way
      if (await isAuthFailure(_siFailedPage, r.primary.steps, _siStep)) return false;
      const pause = await evalOn(_siFailedPage, pageScripts.pauseSignProbe, undefined, 1200).catch(() => null);
      return !(pause && pause !== EVAL_TIMED_OUT && loginSignals.looksPaused(pause));
    };
    const armed = await handoverMod.arm(r.context, _siFailedPage, _askStep, r.runId, { hostOwned: r.hostOwned, hostRunId: r.hostRunId, autoSignal: _signedInNow });
    if (!r.hostOwned) { // our own window, perhaps minimized: bring it forward so the person can see where to sign in
      try {
        const cdp = await r.context.newCDPSession(_siFailedPage);
        const { windowId } = await cdp.send("Browser.getWindowForTarget");
        await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
      } catch (_) {}
    }
    const _parkMs = r.trigger === "scheduled" ? 12 * 60 * 60_000 : HANDOVER_PARK_TTL_MS;
    const _failedAt = runErr.failedAt;
    const timer = await parkPage(r, _siFailedPage, { ttlMs: _parkMs, releaseLock: true,
      onExpire: () => { armed.disarm().catch(() => {}); _discardPark(r.parkKey, "ttl"); } },
      { handoverStepIndex: _failedAt, returnTo: _returnTo, armed });
    log("info", "sign_in_park_created", { run_id: r.runId, skill: r.primary.entry.slug, step_index: _failedAt });
    r.runTracker.emit("park_created", { si: _failedAt, kind: "sign_in" });
    const _resumeAfterSignIn = async (via) => {
      log("info", "sign_in_signalled", { skill: r.primary.entry.slug, step_index: _failedAt, via });
      // Keep the new sign-in for the next run; a failure to save never stops this run from carrying on.
      try {
        await saveReAuthState(r.primary.entry.workspace_id, r.primary.entry.manifest && r.primary.entry.manifest.group_id,
          runErr.apps && runErr.apps[0] && runErr.apps[0].id, r.context, r.hostOwned, [_siFailedPage], authManager, log, args._bucket);
      } catch (e) { log("warn", "sign_in_save_failed", { error: e && e.message }); }
      if (!args._sign_in_here && (_getParkedRecovery(r.parkKey) || {}).armed !== armed) return; // stopped meanwhile
      return _handleTool("execute_skill", {
        skill: r.primary.entry.slug, workspace_id: r.primary.entry.workspace_id, resume_from: _failedAt, _si_resumed: true, answer_popups: args.answer_popups,
        _run_id: r.runId, _trigger: r.trigger, _bucket: args._bucket, inputs: args.inputs, watch: true, dry_run: args.dry_run,
        _pause_before_irreversible: args._pause_before_irreversible, _guard_release: args._guard_release, _guard_skip: args._guard_skip,
        ...(args._sign_in_here ? { _sign_in_here: true, wait_for_auth: args.wait_for_auth } : {}),
      });
    };
    if (args._sign_in_here) {
      // Studio's test is waiting on this call: stay here until the person signs in, then hand back the real result.
      let _waitTimer;
      const via = await Promise.race([armed.signal, new Promise((r) => { _waitTimer = setTimeout(() => r(null), SIGN_IN_HERE_MAX_WAIT_MS); })]);
      clearTimeout(_waitTimer);
      clearTimeout(timer);
      // The resume adopts the park and disarms it itself (see _resumeHandoverStep).
      if (via) {
        runRegistry.end(r.runId); // the resume registers the same run again; it must not count twice against the cap
        return await _resumeAfterSignIn(via);
      }
      // Nobody signed in: drop the park and fall through to the plain "sign in, then run again" failure below.
      await armed.disarm().catch(() => {});
      _setParkedRecovery(r.parkKey, null);
      runErr.authWindowOpened = true; // not "no window": the person had one, so no silent restart is queued
    } else {
      armed.signal.then(_resumeAfterSignIn).catch((e) => log("error", "sign_in_self_resume_failed", { error: e && e.message }));
      return await handoverMod.buildHandoverRequest(_siFailedPage, _askStep, _failedAt, {
        runId: r.runId, httpPort: armed.httpPort, token: armed.token, cmdFile: armed.cmdFile,
      });
    }
  }
  if (runErr.session_expired) {
    await closeDown(r);
    const failedAt = typeof runErr.failedAt === "number" ? runErr.failedAt : null;

    // P0: Application Authentication Recording — a mid-run expiry for an app WITH a learned
    // auth definition is confident enough to auto-retry instead of only telling the person to
    // call execute_skill again by hand (spec §11). Fires a fresh call under the SAME run_id
    // with resume_from set; that call runs the ordinary pre-flight gate in open_browser.js from scratch,
    // which detects the now-known-expired session, opens a login window, and detaches exactly
    // like any other pending sign-in already does — no new detach/registry mechanism needed.
    // Strictly gated: never for the generic detection ladder (hasAuthDefinition — the very
    // confidence gap that made this pre-flight-only in the first place, see captureReAuth's
    // comment), never without agent-enabled resume support, and capped to one retry per
    // original call (_mid_run_reauth) so a pathological repeat expiry can't loop forever.
    // The page was closed above, so the retry cannot resume mid-way: a resumed step would meet a
    // blank tab, and anything an earlier step produced (a downloaded file) is gone. It restarts
    // from the top — only when every earlier step is safe to do twice.
    // A sign-in missing before the first step (notStarted) has no failedAt and nothing to repeat.
    const _restartable = runErr.notStarted || (failedAt !== null && !_onceOnly && Array.isArray(r.primary.steps)
      && !r.primary.inputs.__by_hand && r.primary.steps.slice(0, failedAt).every(_harmlessAll));
    // A person is watching (their own panel, not a scheduled run) and nothing with an effect ran: starting over
    // is the one safe answer (spec O-9), for any app, learned sign-in or not, and it asks no AI.
    if (runErr.authWindowOpened === false && r.trigger !== "scheduled" && r.trigger !== "list" && r.hostOwned
        && _restartable && !args._mid_run_reauth) {
      const retrySlug = (runErr.fromEntry || r.primary.entry).slug;
      log("info", "mid_run_reauth_retry", { run_id: r.runId, skill: retrySlug, step_index: failedAt });
      setImmediate(() => {
        _handleTool(name, { ...args, _run_id: r.runId, resume_from: undefined, step_overrides: undefined, _mid_run_reauth: true }, extra).catch(() => {});
      });
      return {
        content: [{ type: "text", text:
          `${runErr.summary || runErr.message} Opening a sign-in window now — finish signing in and "${retrySlug}" starts again on its own; ` +
          `you do not need to call execute_skill again. Do not use any other browser tool for this task. ` +
          `Check progress with get_execution_status (run_id: ${r.runId}).` }],
        _meta: { "conxa/awaiting_auth": { run_id: r.runId } },
      };
    }

    // A mid-run failure (authWindowOpened: false — see captureReAuth) never opened a
    // window; runErr.message already tells the caller to call execute_skill again to get
    // prompted. Only add the resume_from mechanics there, not "once signed in" — nobody's
    // been prompted to sign in yet. The pre-flight case (authWindowOpened left undefined —
    // a window WAS just opened before any step ran) keeps the original "once signed in" hint.
    // The run's page is closed, so resume_from would only meet a blank tab: start over instead.
    const resumeHint = runErr.authWindowOpened === false
      ? ` Call authenticate for "${(runErr.fromEntry || r.primary.entry).slug}" so the user sees the sign-in screen, then call execute_skill again without resume_from` +
        (_restartable ? "." : _onceOnly ? ` — but ask the user first: step ${failedAt + 1} can't be undone and may already have been done, so check the app.` : ` — but ask the user first: earlier steps already ran and may not be safe to repeat.`) +
        ` Do not use any other browser tool for this task.`
      : (r.effAgentEnabled && failedAt !== null
          ? ` Once signed in, call execute_skill again for "${(runErr.fromEntry || r.primary.entry).slug}" with resume_from: ${failedAt}.`
          : ` Once signed in, call execute_skill again to run this skill.`);
    const _expired = { run_id: r.runId, step_index: failedAt, apps: runErr.apps || [],
      ...(runErr.notStarted ? { not_started: true } : {}), ...(runErr.launchFailed ? { launch_failed: true } : {}) };
    // A scheduled run that lost its sign-in with nothing yet done: it waits for a person and starts again from the
    // top later (the scheduler reads this wording, scheduler_daemon.js::classifyRunResult). One that had already
    // changed something cannot: a hidden page cannot be signed in on, and a second run could repeat the change.
    if (r.trigger === "scheduled" && _restartable && runErr.authWindowOpened === false) {
      // Refused before the first step, the message already says who is missing and that nothing ran.
      const waits = runErr.notStarted ? ""
        : " A scheduled run has nobody to sign in, so it waits and starts again from the top once someone signs in on this computer. Nothing was changed.";
      return { ...err(`${runErr.message}${waits} (run_id: ${r.runId})`),
        _meta: { "conxa/session_expired": _expired } };
    }
    // `_meta` lets a programmatic caller (Build Studio's test) tell "the saved sign-in expired" from
    // a step failure without parsing prose; the text is unchanged for every other client.
    return { ...err(`${runErr.message}${resumeHint} (run_id: ${r.runId})`),
      _meta: { "conxa/session_expired": _expired } };
  }
  return GO_ON;
}

module.exports = { signInLost };
