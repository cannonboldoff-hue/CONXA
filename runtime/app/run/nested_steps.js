"use strict";
// Steps that run other steps: call_workflow, for_each and variant branches.

const { tabsNow, freshTabs } = require("../page/tabs");
const { interpolate } = require("../interpolate");
const { MAX_CALL_DEPTH } = require("../runs/call_workflow");
const { MAX_LOOP_ITERATIONS } = require("../run_config");
const proof = require("../proof/proof");
const { enumerateRows, splitListInput, readTableRows } = require("../resolution");
const { probePresent } = require("../handlers");
const { stepFailure } = require("./failures");
const { declaredOutputNames } = require("./step_info");

// Keys the runtime itself binds for downloads. A called workflow can download a file and a later step
// of the caller can upload it, so these cross the call boundary in both directions; nothing else does.
const DOWNLOAD_INPUT_KEY_RE = /^(downloaded_file|__downloadCount)/;

// "Call another workflow": runs a callee's steps in a scope of their own. The callee sees only the
// inputs the call hands it (plus declared defaults and this run's download bindings), never the
// caller's other values; the caller gets back only the results the call asks for. state.inputs is
// emptied and refilled in place -- other code holds that same object -- and restored in `finally`.
//
// A failure inside the callee is final: it is reported without a step number the caller could resume
// from (a resume would re-run the whole call, repeating work that already happened), and it never
// reaches the agent-recovery round trip, which addresses top-level steps only. Tier A recovery of
// each callee step still runs, inside executeOneStep. A destructive-step guard pause fails closed for
// the same reason it does inside a loop (loopDepth is raised for the duration).
async function runCallWorkflowStep(ctx, state, step, page, i) {
  const call = step.call && typeof step.call === "object" ? step.call : {};
  const slug = String(call.skill || "");
  const stop = (message) => {
    ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
    throw stepFailure(step, i, Object.assign(new Error(message), { badInput: true }), null, state.warnings);
  };
  const info = ctx.callees ? ctx.callees[slug] : null;
  if (!info) stop(`The workflow "${slug}" was not loaded for this run.`);
  const stack = ctx.callStack || [];
  if (stack.includes(slug) || stack.length >= MAX_CALL_DEPTH) stop(`The workflow "${slug}" cannot be called from here (it would call itself, or go too many levels deep).`);

  const handed = {};
  for (const f of info.declaredInputs) {
    if (f && f.name && f.default !== undefined && f.default !== null && f.default !== "") handed[f.name] = f.default;
  }
  for (const [name, value] of Object.entries(call.inputs && typeof call.inputs === "object" ? call.inputs : {})) {
    handed[name] = interpolate(String(value), state.inputs);
  }
  const missing = ((info.entry.manifest && info.entry.manifest.inputs_required) || [])
    .filter((n) => handed[n] === undefined || handed[n] === null || String(handed[n]).trim() === "");
  if (missing.length) stop(`The workflow "${slug}" needs ${missing.join(", ")}, but the value is empty.`);

  const saved = { ...state.inputs };
  const carried = {};
  for (const k of Object.keys(state.inputs)) if (DOWNLOAD_INPUT_KEY_RE.test(k)) carried[k] = state.inputs[k];
  for (const k of Object.keys(state.inputs)) delete state.inputs[k];
  Object.assign(state.inputs, carried, handed);

  const subCtx = { ...ctx, slug: `${ctx.slug}>${slug}`, callStack: [...stack, slug], onStep: undefined };
  const results = {};
  const carriedBack = {};
  state.loopDepth = (state.loopDepth || 0) + 1;
  ctx.tracker.emit("call_start", { si: i, n: info.steps.length });
  try {
    for (let j = 0; j < info.steps.length; j++) await ctx.executeOneStep(subCtx, state, info.steps, j);
    for (const [from, as] of Object.entries(call.outputs && typeof call.outputs === "object" ? call.outputs : {})) {
      if (state.inputs[from] !== undefined) results[String(as)] = state.inputs[from];
      else state.warnings.push(`The workflow "${slug}" did not produce "${from}", so "${as}" was not set.`);
    }
    for (const k of Object.keys(state.inputs)) if (DOWNLOAD_INPUT_KEY_RE.test(k)) carriedBack[k] = state.inputs[k];
    ctx.tracker.emit("call_done", { si: i });
  } catch (err) {
    if (err && !err.cancelled) {
      err.message = `In the called workflow "${slug}": ${err.message}`;
      delete err.failedAt;
      err.calledWorkflow = slug;
    }
    throw err;
  } finally {
    state.loopDepth -= 1;
    for (const k of Object.keys(state.inputs)) delete state.inputs[k];
    Object.assign(state.inputs, saved);
  }
  Object.assign(state.inputs, carriedBack, results);
}

// EXEC-38 — "for each row matching X, do steps A-C." Snapshots the row list ONCE (see
// enumerateRows), then runs the body through executeOneStep per row — the same tab resolution,
// GATE/VERIFY, settle-retry, recovery cascade, and dry-run destructive-skip every top-level step
// gets, not the best-effort/no-recovery path other branch primitives (if_present/try_dismiss/
// wait_for_one_of) use, because a loop body doing real work needs the real thing. Body steps
// carry an `entity_binding.identifier` of `{{<as>_id}}` (author-set), so the existing entityRoots
// narrowing — "exactly one match or fail closed" — does all the per-row scoping; there is no new
// resolution logic here beyond the enumeration itself.
//
// Two mutually exclusive row sources: `rows.container_selector` (a live DOM scan via
// enumerateRows) or `items` (a named runtime input, split on commas via splitListInput) — a
// loop over "the rows on this page" vs. a loop over "the files/values the caller named". The
// compiler/patch_gate enforce exactly one is set; everything past enumeration (cap, save/
// restore, on_row_error, dry-run, recovery, telemetry) is identical for both.
//
// ponytail: onStep/telemetry `si` values inside the loop body are body-LOCAL indices (0..N),
// not composite paths into the outer step list — a body step's progress/telemetry can collide
// in number with a top-level step's. Upgrade to composite indices ("5.2.1") only if a real
// caller needs to disambiguate; for a first cut this is cosmetic, not a correctness issue.
async function runForEachStep(ctx, state, step, page, i) {
  const spec = (step.rows && typeof step.rows === "object") ? step.rows : {};
  const asName = String(step.as || "row").trim() || "row";
  const bodySteps = Array.isArray(step.steps) ? step.steps : [];

  // "A loop step without a cap fails at load" — refuse rather than guess a default. An
  // unbounded loop combined with an irreversible action is exactly how automation software
  // damages a customer's database (PROD-3-DRYRUN's own rationale, restated for iteration).
  const declaredCap = Number(step.max_iterations);
  if (!Number.isInteger(declaredCap) || declaredCap <= 0) {
    const capErr = Object.assign(
      new Error("for_each step has no max_iterations — refusing to run an uncapped loop"),
      { badInput: true },
    );
    ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
    throw stepFailure(step, i, capErr, null, state.warnings);
  }
  const cap = Math.min(declaredCap, MAX_LOOP_ITERATIONS);
  const onRowError = step.on_row_error === "continue" ? "continue" : "stop";

  // EXEC-38 items source: a loop driven by a named runtime input (comma-separated text) instead
  // of a DOM row scan — no live page to enumerate, so no container/entity-binding scoping
  // applies to the body (entityRoots already no-ops when a body step carries none).
  // A rows loop (`items_rows`): the named input is a table, one object per row, with the declared `columns`.
  // Row ids are positions (a table may repeat a value, and a resumed run must find the same row again).
  let tableRows = null;
  if (step.items_rows) {
    try {
      tableRows = readTableRows(state.inputs[step.items_rows], step.columns, cap);
    } catch (tableErr) {
      ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
      throw stepFailure(step, i, Object.assign(tableErr, { badInput: true }), null, state.warnings);
    }
  }
  const rowIds = tableRows
    ? tableRows.map((_, n) => String(n))
    : step.items
      ? splitListInput(state.inputs[step.items], cap)
      : await enumerateRows(page, spec, cap);
  ctx.tracker.emit("for_each_start", { si: i, total: rowIds.length, cap });

  // Save/restore around the WHOLE loop, not per-iteration — every iteration sets these fresh
  // before its body runs, so there is nothing to restore in between; only a later top-level step
  // (or an outer for_each, if one ever wraps another) must not see loop-local state leak out.
  const idKey = `${asName}_id`;
  const idxKey = `${asName}_index`;
  const hadId = Object.prototype.hasOwnProperty.call(state.inputs, idKey);
  const hadIdx = Object.prototype.hasOwnProperty.call(state.inputs, idxKey);
  const prevId = state.inputs[idKey];
  const prevIdx = state.inputs[idxKey];
  // `row.<column>` names a rows loop binds: remembered and restored the same way as the two above.
  const colKeys = tableRows ? step.columns.map((c) => `${asName}.${c}`) : [];
  const prevCols = colKeys.map((k) => [k, Object.prototype.hasOwnProperty.call(state.inputs, k), state.inputs[k]]);

  let processed = 0;
  let failed = 0;
  // An extract in the body overwrites one input per row; keep every row's value, in row order, and
  // hand the caller the list once the loop is done (a failed/skipped row contributes nothing).
  const bodyOutputs = declaredOutputNames(bodySteps);
  const perRow = Object.fromEntries(bodyOutputs.map((n) => [n, []]));

  // Resuming a guard pause that happened inside this loop: continue AT the paused row and body step.
  // The row is found by its id, not its position, because rows the run already deleted are gone.
  let startIdx = 0;
  let startBody = 0;
  const resume = ctx.resumeLoop && ctx.resumeLoop.stepIndex === i ? ctx.resumeLoop : null;
  if (resume) {
    ctx.resumeLoop = null;
    startIdx = rowIds.indexOf(resume.rowId);
    if (startIdx < 0) {
      ctx.tracker.emit("step_fail", { si: i, fc: "loop_row_missing" });
      throw stepFailure(step, i, new Error(
        "The test paused on a row that is no longer on the page, so it can't continue where it stopped. Run the test again."
      ), null, state.warnings);
    }
    startBody = Number(resume.bodyIndex) || 0;
    for (const n of bodyOutputs) perRow[n] = Array.isArray(resume.perRow && resume.perRow[n]) ? [...resume.perRow[n]] : [];
  }

  // What happened to each item (proof.itemsText). Rows done before a resumed pause are carried with the cursor.
  const labelOf = (idx) => String(tableRows ? tableRows[idx][step.columns[0]] : rowIds[idx]).replace(/\s+/g, " ").trim().slice(0, 80);
  const items = rowIds.map((_, idx) => ({ item: labelOf(idx), status: "not_started" }));
  if (resume && Array.isArray(resume.items)) resume.items.forEach((x, idx) => { if (items[idx] && idx < startIdx) items[idx].status = x.status; });
  // The report for the result, and the input value that would run only what nothing was done for. A list read off the
  // page has no input to hand back.
  const report = () => {
    const rest = items.map((x, idx) => (x.status === "failed" || x.status === "not_started" ? idx : -1)).filter((n) => n >= 0);
    const name = step.items_rows || step.items || null;
    const value = tableRows ? rest.map((n) => tableRows[n]) : rest.map((n) => rowIds[n]).join(", ");
    return { step: i, items: items.map((x) => ({ ...x })), redo: name && rest.length ? { [name]: value } : null };
  };
  const unproven = () => state.proof.notes.length + (state.proof.waits || []).length + state.proof.items.length;

  const tabsBefore = tabsNow(ctx.tabs);
  state.loopDepth = (state.loopDepth || 0) + 1; // RT-9: a pause inside the body carries state.loopCursor
  try {
    for (let idx = startIdx; idx < rowIds.length; idx++) {
      const before = { unproven: unproven(), sent: ctx.sentDataCount || 0, gone: state.skippedByInput.filter((s) => s.input === "record not on the page").length };
      const resumingRow = idx === startIdx && !!resume;
      if (idx > startIdx) freshTabs(ctx.tabs, tabsBefore, bodySteps);
      state.inputs[idKey] = tableRows ? tableRows[idx][step.columns[0]] : rowIds[idx];
      state.inputs[idxKey] = idx;
      if (tableRows) for (const c of step.columns) state.inputs[`${asName}.${c}`] = tableRows[idx][c];
      if (!resumingRow) for (const n of bodyOutputs) delete state.inputs[n];
      try {
        for (let j = resumingRow ? startBody : 0; j < bodySteps.length; j++) {
          state.loopCursor = { stepIndex: i, rowId: rowIds[idx], bodyIndex: j };
          await ctx.executeOneStep(ctx, state, bodySteps, j);
        }
        for (const n of bodyOutputs) if (state.inputs[n] !== undefined) perRow[n].push(state.inputs[n]);
        processed++;
        items[idx].status = state.skippedByInput.filter((s) => s.input === "record not on the page").length > before.gone
          ? "skipped" : unproven() > before.unproven ? "not_confirmed" : "done";
      } catch (bodyErr) {
        // Cancellation and a stopped hand-over are never row-level failures — they must always
        // propagate immediately regardless of on_row_error. A hand-over inside the body that outlasts
        // the in-call wait stops the run (waitForPerson): a pause here would lose the row cursor.
        if (bodyErr && bodyErr.guardPause && bodyErr.loop) {
          bodyErr.loop.perRow = JSON.parse(JSON.stringify(perRow));
          bodyErr.loop.items = items.map((x) => ({ ...x }));
          throw bodyErr;
        }
        if (bodyErr && (bodyErr.cancelled || bodyErr.handoverPause || bodyErr.handoverFailed)) throw bodyErr;
        failed++;
        // "failed" only when nothing says the app got anything for this item: otherwise it may have happened.
        items[idx].status = bodyErr.couldntConfirm || bodyErr.actionMayHaveTakenEffect || bodyErr.mayHaveActed
          || (ctx.sentDataCount || 0) > before.sent ? "not_confirmed" : "failed";
        ctx.tracker.emit("for_each_row_fail", { si: i, row_index: idx, continued: onRowError === "continue" });
        if (onRowError !== "continue") {
          // Stopped with earlier items proven: that is partly done, not a plain failure. Running the whole list again
          // would repeat what worked, so no recovery round or resume is offered (failure_response.js, server/execute/failed.js).
          if (!ctx.dryRun && proof.itemsVerdict(items) === "partly") {
            state.proof.items.push(report());
            bodyErr.partlyDone = true;
          }
          throw bodyErr;
        }
      }
    }
  } finally {
    state.loopDepth -= 1;
    state.loopCursor = null;
    if (hadId) state.inputs[idKey] = prevId; else delete state.inputs[idKey];
    if (hadIdx) state.inputs[idxKey] = prevIdx; else delete state.inputs[idxKey];
    for (const [k, had, val] of prevCols) { if (had) state.inputs[k] = val; else delete state.inputs[k]; }
  }
  for (const n of bodyOutputs) {
    if (perRow[n].length) state.inputs[n] = perRow[n]; else delete state.inputs[n];
  }

  // Reached only when the loop did NOT throw out of the try above — either every row succeeded,
  // or on_row_error absorbed some failures ("stop" mode already exited via the propagated throw
  // before this line runs). `processed`/`failed` were already tracker-only telemetry
  // (for_each_done below) that never reached the run's own result — a "continue" loop with rows
  // skipped, or an empty items list, could complete and report plain success with nothing (or
  // less than everything) actually done. Pushing into state.warnings surfaces it in the same
  // "Warning:\n..." block the final result text already appends (server/execute/result.js's _allWarnings).
  if (rowIds.length === 0) {
    state.warnings.push(`Loop at step ${i + 1} found no items to process — "${step.items_rows || step.items || "rows"}" was empty.`);
  } else if (failed > 0) {
    state.warnings.push(`Loop at step ${i + 1}: ${failed} of ${rowIds.length} item(s) failed and were skipped (on_row_error: continue).`);
  }
  const verdict = ctx.dryRun ? null : proof.itemsVerdict(items);
  if (verdict) {
    state.proof.items.push(report());
    if (verdict === "partly") state.proof.partly = true;
    else state.proof.nothingProven = true;
  }

  ctx.tracker.emit("for_each_done", { si: i, processed, failed, total: rowIds.length });
}

// Picks the first option whose probe (an identity bundle or a selector) is on the page, polling up to
// timeout_ms, and runs that option's steps as full steps. None appearing is a failure: this is the
// workflow itself, and carrying on without it would report a pass for work that never happened.
async function runVariantBranchStep(ctx, state, step, page, i) {
  const options = Array.isArray(step.options) ? step.options.filter((o) => o && typeof o === "object") : [];
  if (!options.length) {
    ctx.tracker.emit("step_fail", { si: i, fc: "bad_input" });
    throw stepFailure(step, i, Object.assign(new Error("branch step has no options"), { badInput: true }), null, state.warnings);
  }
  const deadline = Date.now() + (Number(step.timeout_ms) || 5000);
  let chosen = -1;
  for (;;) {
    for (let k = 0; k < options.length && chosen < 0; k++) {
      if (await probePresent(page, options[k], state.inputs, 0)) chosen = k;
    }
    if (chosen >= 0 || Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (chosen < 0) {
    ctx.tracker.emit("step_fail", { si: i, fc: "branch_no_match" });
    throw stepFailure(step, i, new Error(
      "None of the known ways this workflow can go from here appeared on the page. The app may have changed, or it is a way nobody recorded yet.",
    ), null, state.warnings);
  }
  ctx.tracker.emit("branch_chosen", { si: i, opt: chosen });
  const body = Array.isArray(options[chosen].steps) ? options[chosen].steps : [];
  state.forkDepth = (state.forkDepth || 0) + 1; // a guard pause has no cursor inside a branch body yet
  try {
    for (let j = 0; j < body.length; j++) await ctx.executeOneStep(ctx, state, body, j);
  } finally {
    state.forkDepth -= 1;
  }
}

module.exports = {
  runCallWorkflowStep,
  runForEachStep,
  runVariantBranchStep,
};
