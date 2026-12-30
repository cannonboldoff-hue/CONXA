"use strict";
// A run that got through its plan: close down, clear what a failure would have kept, and word the answer.

const { capture } = require("../../page/page_geometry");
const { appendRecoveryEvent, clearRetryBudget } = require("../../run");
const recoveryStage = require("../../recovery/recovery_stage");
const proofMod = require("../../proof/proof");
const { log } = require("../logger");
const { closeDown } = require("./end");

async function succeed(r) {
  // No session save on success: the context holds every group app's session merged together, and
  // dumping that back would blur per-app boundaries. Each app's own session file is written only
  // by beginInteractiveAuth's sign-in and refreshed by getGroupAuthContext's per-app pre-flight.
  const url  = r.page.url();
  const shot = process.env.CONXA_CAPTURE_SUCCESS_SCREENSHOT === "1"
    ? await capture(r.page, { type: "png" })
    : null;
  await Promise.allSettled(r.downloadSaves);
  await closeDown(r, { closedPhase: true });

  for (const one of r.resolved) {
    clearRetryBudget(one.entry.slug);
    recoveryStage.clearForSlug(one.entry.slug); // reset Tier 3/4 escalation + digest maps
    appendRecoveryEvent({ event: "run_success", slug: one.entry.slug, steps_executed: one.steps.length });
  }

  // The run's outcome from what its steps proved. A dry run withheld its risky steps, so it claims no more.
  const _outcome = r.dryRunSkipped.length ? "done"
    : proofMod.runOutcome({ stopped: r.nothingProven && !r.partly, partly: r.partly, notes: r.proofNotes.length });
  r.runTracker.emit("wf_ok", {
    dur: Date.now() - r.wfStartAt,
    tot: r.resolved.reduce((n, r) => n + r.steps.length, 0),
    rec: r.totalRecovered,
    oc: _outcome,
  });
  // Flush happens once, in `finally`, for every exit path — see there.

  log("info", "execute_success", { run_id: r.runId, skill: r.primary.entry.slug, url });

  const downloadNote = r.downloads.length
    ? `\nDownloaded files:\n${r.downloads.map(p => `  ${p}`).join("\n")}`
    : "";
  // The work the run proved, not just ran: without it a caller sees only the download and doubts the upload.
  const confirmed = r.proofSteps.filter((p) => p.effect_kind && p.verdict === "proven" && (p.rung === "completed" || p.rung === "result_exists"));
  const confirmedNote = confirmed.length
    ? `\nConfirmed:\n${confirmed.map((p) => `  - step ${p.index + 1} (${String(p.effect_kind).replace(/_/g, " ")}): ${p.rung === "result_exists" ? "the result was found in the app" : "the app finished it"}`).join("\n")}`
    : "";
  const warningNote = r.allWarnings.length
    ? `\n\nWarning:\n${r.allWarnings.map(w => `  ${w}`).join("\n")}`
    : "";
  const dryRunNote = r.dryRunSkipped.length
    ? `\n\nDry run: ${r.dryRunSkipped.length} committing step(s) skipped (resolved but never acted on):\n` +
      r.dryRunSkipped.map(s => `  - ${s.intent || `step ${s.index + 1}`}`).join("\n")
    : "";
  const leadWord = r.dryRunSkipped.length ? "Dry run complete." : proofMod.leadWord(_outcome);
  const checkNote = r.proofNotes.length && !r.dryRunSkipped.length
    ? `\n\nPlease check:\n${r.proofNotes.map(n => `  - ${n}`).join("\n")}`
    : "";
  // What the run found, in the text (every client sees it) and as structured content (a caller that
  // wants to act on it). Absent entirely when no step extracted anything, so a run without outputs
  // returns exactly what it always did.
  const outputNames = Object.keys(r.outputs);
  // An agent span's answer is an object: written out, not "[object Object]" (WF-13).
  const outputNote = outputNames.length
    ? `\n\nOutputs:\n${outputNames.map(k => `  ${k}: ${r.outputs[k] !== null && typeof r.outputs[k] === "object" ? JSON.stringify(r.outputs[k]) : r.outputs[k]}`).join("\n")}`
    : "";
  // A step skipped because the page no longer had it says that, not something about inputs (T-UX-54).
  const _gone = (x) => x.input === "not on the page" || x.input === "record not on the page";
  const _skipList = (rows, why) => rows.map(x => `  - ${x.intent || `step ${x.index + 1}`} (${why(x)})`).join("\n");
  const skippedNote = r.skippedByInput.length
    ? (r.skippedByInput.some(x => !_gone(x))
      ? `\n\nSkipped because an input was empty or different:\n${_skipList(r.skippedByInput.filter(x => !_gone(x)), x => x.input)}` : "")
      + (r.skippedByInput.some(_gone) ? `\n\nSkipped, not there this time:\n${_skipList(r.skippedByInput.filter(_gone), () => "not on the page")}` : "")
    : "";
  const itemsNote = r.proofItems.length ? `\n\n${proofMod.itemsText(r.proofItems)}` : "";
  const content = [{ type: "text", text: `${leadWord} URL: ${url}${itemsNote}${confirmedNote}${downloadNote}${outputNote}${skippedNote}${checkNote}${warningNote}${dryRunNote}\n(run_id: ${r.runId})` }];
  if (shot) content.push({ type: "image", data: shot.toString("base64"), mimeType: "image/png" });
  // `outcome` first for any caller that reads structure, the leading words above for everyone else.
  return { content, structuredContent: {
    outcome: _outcome,
    steps: r.proofSteps.slice(0, 200),
    ...(r.proofItems.length ? { items: r.proofItems.slice(0, 20) } : {}),
    ...(outputNames.length ? { outputs: { ...r.outputs } } : {}),
  } };
}

module.exports = { succeed };
