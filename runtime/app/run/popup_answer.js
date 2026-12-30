"use strict";
// Resuming an agent pause: answering the popup on a step that is not a fork.

const { appendRecoveryEvent } = require("../recovery/recovery_log");
const fork = require("../popups/fork");
const { verifyStep } = require("../proof/assertions");
const { stepFailure } = require("./failures");
const { observeDialog } = require("./page_watch");
const { emitVerifyResult, proveStep } = require("./prove");
const { setBoxShim, dismissNativeQuestions } = require("./native_box");
const {
  clickDialogButtonByLabel,
  fillPopupFields,
  confirmForkDialogClosed,
  countSurface,
} = require("./popup_controls");

// Resume of an agent pause on a step that is NOT a fork: answer the popup with the chosen button, then
// either carry on (the step's own action had not run) or only re-check its result (it had: running it
// again could do the work twice). Called from executeOneStep when server/execute/resume_fork.js bound the answer.
// Returns true when the step is finished (its result was re-checked), false when it should now run.
async function answerBlockingPopup(ctx, state, step, page, i, openedTab = null) {
  const choice = String(state.inputs[`__fork_choice_${i}`]);
  const acted = state.inputs[`__fork_acted_${i}`] === 1;
  const byAgent = state.inputs[`__fork_agent_${i}`] === 1;
  // Wording only: Studio's test put the popup to the person, not to a model (BUILD-117 (4)). Every rule stays the agent's.
  const byPerson = state.inputs[`__fork_person_${i}`] === 1;
  const baseline = state.inputs[`__fork_baseline_${i}`] || null; // the page before the step's own action (server/execute/resume_fork.js)
  const shim = state.inputs[`__fork_shim_${i}`] === 1; // the box was refused in the page, none is open (armBoxShim)
  const fills = state.inputs[`__fork_fills_${i}`] || null;
  for (const k of ["choice", "acted", "agent", "person", "baseline", "shim", "fills"]) delete state.inputs[`__fork_${k}_${i}`];
  const fail = (code, message, extra = {}) => {
    dismissNativeQuestions(ctx.dialogQueue); // the run ends here: an OK/Cancel box left open would hang its evidence
    ctx.tracker.emit("step_fail", { si: i, fc: code });
    throw stepFailure(step, i, Object.assign(new Error(message), extra), null, state.warnings);
  };
  const who = byAgent && !byPerson ? "agent" : "human";
  const byWhom = byAgent && !byPerson ? "by the assistant" : "by a person";

  if (choice === fork.STOP_CHOICE) {
    ctx.tracker.emit("fork_decided", { si: i, st: "unknown", mode: "stop", src: who });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, mode: "stop", source: who });
    fail("fork_stopped_by_user", "Stopped at the popup, as you chose.", { forkDecisionNeeded: true });
  }

  if (shim) {
    // The page already got Cancel when the step ran. OK: run the step again with OK armed for its next confirm().
    // Cancel: nothing more to press, the step's result is only re-checked below.
    const ok = fork.norm(choice) === "ok";
    countSurface(ctx, state, step, i, "unknown", "confirm");
    ctx.tracker.emit("fork_decided", { si: i, st: "unknown", opt: choice, mode: "run", src: who });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", option: choice, mode: "run", source: who, title: "confirm" });
    state.warnings.push(`The page's OK/Cancel box was answered with "${choice}" ${byWhom}.`);
    if (ok) {
      await setBoxShim(page, true, state, true);
      return false;
    }
  }
  const probe = shim ? null : await observeDialog(page, ctx);
  if (!probe) {
    // Whoever answered (or the person, in the page) already closed it.
    if (!shim) ctx.tracker.emit("fork_decided", { si: i, st: "unknown", mode: "handled_in_page", src: who });
  } else {
    const labels = new Set(fork.probeLabelsRaw(probe).map((l) => fork.norm(l)));
    const title = probe.title || "a popup";
    if (!labels.has(fork.norm(choice))) {
      fail("fork_choice_invalid", `The popup changed: "${choice}" is no longer one of its buttons.`, { badInput: true });
    }
    // Checked again at click time, not only when the choices were offered: the popup may have changed.
    if (byAgent && fork.isIrreversibleLabel(choice)) {
      fail("fork_decision_needed", `"${choice}" can't be undone, so it is never chosen automatically. Nothing was changed.`, { forkDecisionNeeded: true });
    }
    countSurface(ctx, state, step, i, "unknown", title);
    ctx.tracker.emit("fork_decided", { si: i, st: "unknown", opt: choice, mode: "run", src: who });
    appendRecoveryEvent({ event: "fork_decision", slug: ctx.slug, step_index: i, state: "unknown", option: choice, mode: "run", source: who, title });
    if (ctx.dryRun) {
      state.warnings.push(`Dry run: did not click "${choice}" in the "${title}" popup.`);
    } else {
      try {
        if (probe.native) {
          // The page's own OK/Cancel box: pressed through the browser, with the button the caller named. A prompt keeps
          // the text the page put in it; nothing is typed.
          const d = ctx.dialogQueue.shift();
          if (fork.norm(choice) === "ok") await d.accept(typeof d.defaultValue === "function" ? d.defaultValue() : undefined);
          else await d.dismiss();
        } else {
          await fillPopupFields(page, probe, fills);
          await clickDialogButtonByLabel(page, choice);
        }
      } catch (e) {
        ctx.tracker.emit("step_fail", { si: i, fc: "fork_click_failed" });
        throw stepFailure(step, i, e, null, state.warnings);
      }
      await confirmForkDialogClosed(ctx, state, step, page, i, fork.surfaceSignature(probe), title, choice);
    }
    state.warnings.push(probe.native
      ? `The page's OK/Cancel box was answered with "${choice}" ${byWhom}.`
      : `The "${title}" popup was answered with "${choice}" ${byWhom}.`);
  }

  if (!acted) return false; // the way is clear: do the step (again), then its own check
  // The step had already passed and left this popup behind: check its result, never redo it.
  const verdict = await verifyStep(page, step, state.inputs, baseline, ctx.dialogQueue, { openedTab }).catch(() => null);
  if (verdict && verdict.pass) {
    emitVerifyResult(ctx, i, verdict);
    await proveStep(ctx, state, step, i, { verify: verdict });
    ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_after_popup" });
    state.hasExecutedStep = true;
    state.prevStepType = step.type;
    state.prevPage = page;
    return true;
  }
  fail("verify_fail_after_popup", `Step ${i + 1} had already run; after the popup was answered its result still could not be confirmed. It was not run again.`, { verifyFail: true });
  return true;
}

module.exports = {
  answerBlockingPopup,
};
