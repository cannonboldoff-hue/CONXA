"use strict";
// One more try for a failed step once the page stops changing: re-check if it may have acted, else redo.

const {
  SETTLE_RETRY_ENABLED,
  SETTLE_BUDGET_MS,
  RECHECK_CAP_MS,
  SETTLE_POLL_MS,
} = require("../../run_config");
const { waitForSettle } = require("../../page/settle");
const { captureEarlyDomSnapshot } = require("../../resolution");
const { provesLanded, verifyStep } = require("../../proof/assertions");
const { executeStep } = require("../../handlers");
const { confirmCompleted } = require("../completion_gate");
const { emitVerifyResult, proveStep } = require("../prove");
const { noteTypedBox } = require("../typed_boxes");
const { DONE, stepDone } = require("./done");

async function settleRetry(s) {
  const { ctx, state, i, step, page, preShot, stateBaseline, completion, openedTab } = s;
  let { primaryErr } = s; // the retry may replace it; written back below
  // EXEC-37 — settle-detection fallback, before the recovery cascade. A currently-passing run
  // never reaches this: only a step that already failed gets one more chance, once the page
  // visibly stops changing (no DOM/text churn, no visible busy indicator). Two shapes, matching
  // what already happened:
  //   - the action itself may have never dispatched (verifyFail unset AND the withLocator seam
  //     never marked mayHaveActed): safe to retry the whole action + verify once settled.
  //   - the action may already have landed — either its post-condition just didn't hold yet
  //     (verifyFail) or the dispatch itself may have fired before throwing (mayHaveActed, same
  //     signal cascade.js's own guard uses at EXEC-24): re-clicking risks a double-submit on a
  //     non-idempotent step (step_utils.js::isNonIdempotent) — so only re-verify, never re-act.
  let mayHaveActed = !!(primaryErr.verifyFail || primaryErr.mayHaveActed);
  if (SETTLE_RETRY_ENABLED && !primaryErr.partlyDone) {
    const settle = await waitForSettle(page, { budgetMs: SETTLE_BUDGET_MS, pollMs: SETTLE_POLL_MS }).catch(() => null);
    if (settle && settle.waitedMs > SETTLE_POLL_MS) {
      if (mayHaveActed) {
        ctx.tracker.emit("settle_retry", { si: i, waited: settle.waitedMs, phase: "verify", ok: settle.settled });
        const verdict2 = await verifyStep(page, step, state.inputs, stateBaseline, ctx.dialogQueue, { capMs: RECHECK_CAP_MS, openedTab }).catch(() => null);
        // "Nothing to check" passes verification, and so does an optional check that said "no", but neither proves anything
        // about an action that threw: only a check that was made and held counts. Otherwise the step goes on to recovery.
        if (provesLanded(verdict2, stateBaseline)) {
          emitVerifyResult(ctx, i, verdict2);
          const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
          await proveStep(ctx, state, step, i, { verify: verdict2, gate: gateV, preShot, notebook: completion.notebook });
          await noteTypedBox(ctx, state, step, page);
          ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_compiled_settled" });
          stepDone(state, step, page);
          return DONE;
        }
      } else {
        ctx.tracker.emit("settle_retry", { si: i, waited: settle.waitedMs, phase: "action", ok: settle.settled });
        try {
          const io2 = { downloadQueue: ctx.downloadQueue, dialogQueue: ctx.dialogQueue, runKeep: state };
          await executeStep(page, step, state.inputs, io2);
          await noteTypedBox(ctx, state, step, page);
          const verdict2 = await verifyStep(page, step, state.inputs, stateBaseline, ctx.dialogQueue, { openedTab });
          emitVerifyResult(ctx, i, verdict2);
          if (verdict2.pass) {
            const gateV = await confirmCompleted(ctx, state, step, i, page, completion, preShot);
            await proveStep(ctx, state, step, i, { verify: verdict2, gate: gateV, preShot, notebook: completion.notebook, filesChosen: io2.filesChosen, heldValue: io2.heldValue });
            ctx.tracker.emit("tier_ok", { si: i, tier: "tier1_compiled_settled" });
            stepDone(state, step, page);
            return DONE;
          }
          primaryErr = Object.assign(new Error(`Verification failed after settle: ${verdict2.channel}`), {
            verifyFail: true,
            verifyResults: verdict2.results,
          });
        } catch (retryErr) {
          if (retryErr && retryErr.completionGate) throw retryErr;
          primaryErr = retryErr;
          primaryErr.earlyDomSnapshot = await captureEarlyDomSnapshot(page, step, state.inputs);
          primaryErr.failedPage = page;
        }
        mayHaveActed = !!(primaryErr.verifyFail || primaryErr.mayHaveActed); // this second try may have acted (PG-29)
      }
    }
  }
  Object.assign(s, { primaryErr, mayHaveActed });
}

module.exports = {
  settleRetry,
};
