"use strict";
// App faults and sign-in walls seen on the page, before or after a step.

const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { SIGN_IN_PAGE_RE, pathOf } = require("../sign_in/login_paths");
const fork = require("../popups/fork");
const pageStatus = require("../page/page_status");
const { isSecretInput } = require("../redact");
const { classifyFault, faultMessage, wallAfter } = require("../proof/fault_classify");
const { asObject } = require("../step_utils");
const { HUMAN_CHECK_MESSAGE, robotCheckShowing } = require("../page/human_check");
const { stepFailure, unexpectedAlert } = require("./failures");
const { landedAsRecorded } = require("./sign_in");

// What the app says is wrong, read in every frame of the page: a form inside an iframe shows its refusal there.
// faultProbe()'s lists joined, or null when no frame could be read. The heading is the page's own (first frame).
async function probeFaults(page, arg) {
  const frames = typeof page.frames === "function" ? page.frames().slice(0, 12) : [];
  const seen = (await Promise.all((frames.length ? frames : [page]).map((f) => evalOn(f, pageScripts.faultProbe, arg).catch(() => null))))
    .filter((p) => p && p !== EVAL_TIMED_OUT);
  if (!seen.length) return null;
  const all = (key) => seen.flatMap((p) => p[key] || []);
  return {
    offline: seen.some((p) => p.offline),
    alerts: all("alerts"), invalid: all("invalid"), mine: all("mine"), near: all("near"), fields: all("fields"),
    invalidCount: seen.reduce((n, p) => n + (p.invalidCount || 0), 0),
    passwordBox: seen.some((p) => p.passwordBox),
    heading: seen[0].heading,
  };
}

// EXEC-49 — is this failed step's page showing the app's own refusal? Null when it is not, when a
// popup is asking the person to choose (that is a decision, never a fault), when the step is a fork
// (it handles its own popups), or when a native dialog the next step answers has the renderer blocked.
// An alert nobody answers, and a data-changing request whose connection dropped, are faults.
async function detectFault(ctx, page, step, { mayHaveActed, sinceMs, nextStep = null, notebook = null, inputs = {} }) {
  if (step.type === "outcome_fork") return null;
  const alert = unexpectedAlert(ctx, nextStep);
  if (alert) return alert;
  if (ctx.dialogQueue && ctx.dialogQueue.length) return null;
  const dlg = await evalOn(page, pageScripts.dialogProbe).catch(() => null);
  if (dlg && dlg !== EVAL_TIMED_OUT && fork.isDecisionDialog(dlg)) return null;
  // What this run typed, so a refusal beside one of those boxes is known to be about this run. Never a secret.
  const typed = Object.entries(inputs || {})
    .filter(([k, v]) => !k.startsWith("__") && !isSecretInput(k) && (typeof v === "string" || typeof v === "number"))
    .map(([, v]) => String(v).trim()).filter(Boolean);
  const p = (await probeFaults(page, { typed })) || {};
  const seen = pageStatus.recent(page, sinceMs);
  const lost = notebook ? notebook.mutationFailure() : pageStatus.mutationFailure(page, sinceMs);
  let fault = classifyFault({
    alerts: [...(p.alerts || []), ...(p.invalid || [])],
    mine: p.mine,
    near: p.near,
    offline: !!p.offline,
    status: seen ? seen.status : null,
    dropped: lost ? lost.why : null,
    mayHaveActed,
  });
  const fields = Array.isArray(p.fields) ? p.fields.filter((f) => f && f.text) : [];
  // The browser itself refused a value the person tried to send ("Please fill out this field."): a rejected form,
  // whatever its words are. Only for a step that may have acted, like any other text the page shows.
  const refused = !fault && mayHaveActed && fields.find((f) => f.native);
  if (refused) fault = { kind: "validation", source: "text", evidence: String(refused.text).slice(0, 120) };
  // Name the field the refusal is about when the message came from one (BUILD-107 (2)).
  if (fault && fault.source === "text") {
    const owner = fields.find((f) => f.field && String(f.text).replace(/\s+/g, " ").trim().startsWith(fault.evidence.slice(0, 60)));
    if (owner) fault.field = owner.field;
  }
  return fault && fault.kind === "auth_expired" && landedAsRecorded(step, page) ? null : fault;
}

// "Looked finished" is not "was accepted": after the plan's last acting step the page may be showing a refusal, a
// sign-in page or a robot check that the gate's own narrow reading does not see (LFB-017, LFB-018).
async function wallAfterStep(step, page, completion) {
  const before = completion.faultBefore;
  // A read that failed before the action leaves nothing to compare with. `undefined` is a re-check after a pause.
  if (before !== null && before !== EVAL_TIMED_OUT) {
    const after = await probeFaults(page);
    if (after) {
      const target = asObject(asObject(step.identity_bundle).fingerprint);
      let url = "";
      try { url = page.url(); } catch (_) { /* gone */ }
      const wall = wallAfter(before, after, {
        signInPath: SIGN_IN_PAGE_RE.test(pathOf(url)) && !SIGN_IN_PAGE_RE.test(pathOf(asObject(completion.baseline).url)),
        landedAsRecorded: landedAsRecorded(step, page),
        signsOut: /\b(log ?out|sign ?out)\b/i.test(`${target.inner_text || ""} ${target.aria_label || ""}`),
      });
      if (wall) return { kind: wall.kind, message: faultMessage(wall) };
    }
  }
  return !completion.robotBefore && await robotCheckShowing(page) ? { kind: "human_check", message: HUMAN_CHECK_MESSAGE } : null;
}

function stopOnWallAfter(ctx, state, step, i, preShot, wall) {
  if (!wall) return;
  ctx.tracker.emit("step_fail", { si: i, fc: `fault_${wall.kind}` });
  const cause = Object.assign(new Error(wall.message), { fault: true, faultKind: wall.kind, actionMayHaveTakenEffect: true });
  throw Object.assign(stepFailure(step, i, cause, preShot, state.warnings), { completionGate: true });
}

module.exports = {
  probeFaults,
  detectFault,
  wallAfterStep,
  stopOnWallAfter,
};
