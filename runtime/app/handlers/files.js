"use strict";
// Step handlers: upload and download, including files opened in a tab.

const pageScripts = require("../page_scripts");
const { interpolate } = require("../interpolate");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { ACTION_TIMEOUT_MS, DOWNLOAD_WAIT_TIMEOUT_MS } = require("../run_config");
const { asObject } = require("../step_utils");
const { pollPositive } = require("../proof/assertions");
const { shownAnswer } = require("../page/tabs");
const fs = require("fs");
const path = require("path");
const { DOWNLOAD_ONLY_PLACEHOLDER_RE, resolveUploadPaths } = require("../page/uploads");
const { runLocatorStep } = require("../page/locators");
const { HANDLERS } = require("./table");

Object.assign(HANDLERS, {
  upload: async (page, step, inputs, ctx) => {
    const rawValue = String(step.value || "");
    const resolved = interpolate(rawValue, inputs);
    // Only the compiler-controlled downloaded_files_dir placeholder qualifies for cleanup — a
    // hand-authored {{file_path}} that happens to point at a real directory must never have its
    // files deleted out from under the user. Moved up (was computed just before runLocatorStep
    // below) so the BUILD-31 guard right after can use it too.
    const isSharedDownloadsDir = resolved === inputs.downloaded_files_dir;
    // A bare {{downloaded_file...}}-style placeholder that resolved to "" isn't a missing
    // declared input — filter_runtime_only_inputs (compiler) deliberately never declares these,
    // so telling the user to "supply" one is a dead end. It means the recorded download for this
    // step didn't produce a file during this run (timed out, or the download never fired).
    if (!resolved.trim() && DOWNLOAD_ONLY_PLACEHOLDER_RE.test(rawValue.trim())) {
      throw new Error(
        "upload step has no file path — the recorded download for this step didn't produce a " +
        "file during this run (it may have timed out or never started)",
      );
    }
    // BUILD-31: unlike the single-file downloaded_file* placeholders (bound by the
    // download_observed handler only once a real file exists, and throwing badInput otherwise),
    // server/execute/run_skills.js sets inputs.downloaded_files_dir unconditionally at run start — it is never the
    // empty string, so the guard above can never fire for it, even when zero files were ever
    // downloaded and the directory doesn't exist. Check for that directly: a run-per-run check,
    // not a bind-time one, since the same placeholder may be read by several upload steps at
    // different points in the run, some before and some after a download actually lands.
    if (isSharedDownloadsDir) {
      let hasFiles = false;
      try {
        // Mirrors uploads.js::resolveUploadPaths's own directory-expansion filter — same
        // withFileTypes: true idiom, no second statSync round-trip per entry.
        hasFiles = fs.readdirSync(resolved, { withFileTypes: true }).some(entry => entry.isFile());
      } catch (_) { hasFiles = false; } // directory doesn't exist — same as "no files"
      if (!hasFiles) {
        throw Object.assign(new Error(
          "upload step has no file path — the recorded download for this step didn't produce a " +
          "file during this run (it may have timed out or never started)",
        ), { badInput: true });
      }
    }
    const filePaths = resolveUploadPaths(resolved);

    await runLocatorStep(page, step, inputs, async locator => {
      // Whether this control takes one file or many is a property of the live page, not of
      // what happened to be picked while recording — so ask the element, which stays correct
      // for packs compiled before this existed and for a site that changes the control later.
      // Only worth a round-trip when more than one file is actually on the table.
      if (filePaths.length > 1) {
        // Unknown (detached, cross-origin, evaluate blocked) stays permissive: let
        // setInputFiles have its say rather than blocking an upload on a failed probe.
        const _acceptsResult = await evalOn(locator, pageScripts.acceptsMultiple).catch(() => true);
        const acceptsMultiple = _acceptsResult === EVAL_TIMED_OUT ? true : _acceptsResult;
        if (!acceptsMultiple) {
          throw Object.assign(new Error(
            `this upload control accepts only one file, but ${filePaths.length} files were given ` +
            `— pass a single file path instead of a folder`,
          ), { badInput: true });
        }
      }
      await locator.setInputFiles(filePaths, { timeout: ACTION_TIMEOUT_MS });
      // The witness for "the files were chosen": the box itself, read back, never "the step ran". Unreadable is "can't
      // tell". A page that sends the files the moment they are picked often empties its box at once, so only a pick
      // the page keeps for a later press (effect kind choose_files) fails on a box that holds other files or none.
      const held = await evalOn(locator, pageScripts.chosenFileNames).catch(() => EVAL_TIMED_OUT);
      const wanted = filePaths.map((f) => path.basename(f)).sort();
      const same = Array.isArray(held) && held.length === wanted.length && [...held].sort().every((n, k) => n === wanted[k]);
      const keeps = asObject(asObject(step.validation).effect).kind === "choose_files";
      if (keeps && Array.isArray(held) && !same) {
        throw new Error(`the file box did not take the chosen files (it holds ${held.length} of ${wanted.length})`);
      }
      if (ctx) ctx.filesChosen = { answer: same ? "yes" : "cant_tell" };
    });

    // setInputFiles above only confirms the file was attached, not that any upload to a server
    // finished. run/completion_gate.js (proof/completion.js) waits for that after this step.

    // EXEC-19: the compiler already guarantees a downloaded file is bound to at most one upload
    // step (FIFO consumption in upload_binding.py), but nothing removed the file from the shared
    // per-run download folder — so a later bulk upload's own downloaded_files_dir scan could
    // still pick up an earlier upload's already-consumed files. Delete them now that they're
    // genuinely uploaded, matching the rule the compiler already enforces logically. Best-effort:
    // a failed delete must not fail an upload that already succeeded.
    if (isSharedDownloadsDir) {
      for (const filePath of filePaths) {
        try { fs.unlinkSync(filePath); } catch (_) { /* best-effort cleanup */ }
      }
    }
  },
});

/** The first 512 bytes of a saved file as lower-case text, BOM and leading space removed; "" when it cannot be read. */
function fileHead(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(512);
    return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, 512, 0)).replace(/^\uFEFF/, "").trimStart().toLowerCase();
  } catch (_) {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The recording saw the click open this file in a tab, not download it (session.py::_save_opened_files_sync).
function openedInTab(step) {
  try { return JSON.parse(step.value).opened_in_tab === true; } catch (_) { return false; }
}

// Files already saved from a tab, by the answer that brought them: a tab still showing the last row's file is waited on.
const TAKEN = new WeakSet();

// Save the file `page` shows from what the browser already received. The reply is saveOpenFile's.
async function takeOpenFile(page) {
  const answer = shownAnswer(page);
  if (TAKEN.has(answer || page)) return "blank";
  const ask = { url: page.url(), get: !!answer && answer.request().method() === "GET", headers: answer ? answer.headers() : {} };
  const save = (more) => evalOn(page, pageScripts.saveOpenFile, { ...ask, ...more }, DOWNLOAD_WAIT_TIMEOUT_MS);
  let shown = await save({});
  if (shown === "unreadable" && answer) {
    const body = await answer.body().catch(() => null);
    if (body) shown = await save({ body: body.toString("base64") });
  }
  if (shown === EVAL_TIMED_OUT) shown = "saving"; // it may have saved: asking twice could save the file twice
  if (shown === "saving") TAKEN.add(answer || page);
  return shown;
}

HANDLERS["download_observed"] = async (page, step, inputs, ctx) => {
  const queue = ctx && ctx.downloadQueue;
  // Used to silently `return` on every one of these three paths — this step "succeeded" having
  // downloaded nothing, and nothing downstream ever checked. Inside a for_each loop that meant
  // every iteration could report success while quietly downloading some, one, or zero of the
  // files the customer asked for; the final bulk upload only failed if the shared downloads
  // folder ended up COMPLETELY empty, so even a partial miss uploaded happily. `badInput: true`
  // is the same short-circuit for_each's own max_iterations check uses (run/nested_steps.js) — it routes
  // straight to stepFailure, skipping the Tier 1-4 recovery cascade entirely, because no amount
  // of re-finding a selector can produce a download that never fired; there is no selector here
  // to re-find (download_observed compiles with recovery.max_attempts=0, same as every other
  // marker action).
  const noDownload = (why) => {
    throw Object.assign(
      new Error(`Expected a file download at this step, but ${why}.`),
      { badInput: true, fileNotDownloaded: true },
    );
  };
  if (!queue) noDownload("no download tracking was set up for this run");
  const waitSecs = `${Math.round(DOWNLOAD_WAIT_TIMEOUT_MS / 1000)} seconds`;
  // server/execute/listeners.js's `page.on("download", ...)` listener only pushes onto this queue once Playwright's
  // download event actually fires — which can trail the triggering click by real wall-clock time
  // (server round-trip, header negotiation). Checking the queue once and bailing when it's still
  // empty raced that arrival far too often: this step would silently skip binding
  // downloaded_file*, and a later upload step would fail with a "no file path" error that looked
  // like a missing input rather than a download that just hadn't started yet. Wait for an entry
  // to arrive, bounded by the same budget used below for the download itself to finish.
  if (!queue.length && openedInTab(step)) {
    // Nothing downloads by itself: the tab shows the file, so it is saved from there. A site that sends it as a
    // download this time fills the queue instead. A web page may be a "preparing your report" one: it gets the same time.
    let shown = "blank";
    await pollPositive(async () => {
      if (queue.length) return true;
      shown = await takeOpenFile(page);
      return shown === "saving" || shown === "unreadable";
    }, DOWNLOAD_WAIT_TIMEOUT_MS);
    if (!queue.length && shown === "page") noDownload("the website showed a web page instead of the file (it may say the sign-in ran out)");
    if (!queue.length && (shown === "unreadable" || shown === "reading")) noDownload("the website only showed it in a tab, and no exact copy could be saved from there");
    if (!queue.length && shown === "blank") noDownload(`it did not open within ${waitSecs}`);
  }
  if (!queue.length) {
    await pollPositive(() => queue.length > 0, DOWNLOAD_WAIT_TIMEOUT_MS);
  }
  if (!queue.length) {
    noDownload(`none arrived within ${waitSecs} — the click before this step may not have triggered one`);
  }
  const pending = queue.shift();
  const entry = await Promise.race([
    pending,
    new Promise(resolve => setTimeout(resolve, DOWNLOAD_WAIT_TIMEOUT_MS)),
  ]);
  // entry is {error} when server/execute/listeners.js's save itself failed (cancelled, interrupted, empty file...),
  // or undefined when the race above timed out before `pending` resolved — either way no real file
  // exists to bind, and the reason is worth telling the person rather than a generic timeout.
  if (entry && entry.error) {
    const kind = /^(cancelled|interrupted|empty|timeout)\b/.exec(entry.error);
    noDownload(
      kind && kind[1] === "cancelled" ? "the download was cancelled"
        : kind && kind[1] === "interrupted" ? "the download was interrupted before it finished"
          : kind && kind[1] === "empty" ? "the downloaded file was empty or incomplete"
            : kind && kind[1] === "timeout" ? `it did not finish downloading within ${waitSecs}`
              : `the download failed (${entry.error})`,
    );
  }
  if (!entry || !entry.path) {
    noDownload(`it did not finish downloading within ${waitSecs}`);
  }
  if (!/\.html?$/i.test(entry.path) && /^<(!doctype html|html)/.test(fileHead(entry.path))) {
    noDownload("the website sent a web page instead of the file (it may say the sign-in ran out)");
  }
  // Bind the saved path into `inputs` so a later `upload` step in this same run can reference
  // it — `downloaded_file` always holds the latest download, `downloaded_file_N` (1-indexed,
  // in download order) disambiguates when several downloads happen in one run. See
  // conxa_compile/compiler/upload_binding.py's _BindingState for how the compiler decides which
  // one an upload step's value points at (EXEC-10/W-2 — previously a compiled skill had no way
  // to hand a file from one tab to another without an LLM round-trip per file).
  inputs.downloaded_file = entry.path;
  const n = (inputs.__downloadCount = (inputs.__downloadCount || 0) + 1);
  inputs[`downloaded_file_${n}`] = entry.path;
  // A zip is always extracted at download time (server/execute/listeners.js) — bind its sibling extraction
  // folder too, so an upload step the compiler matched against specific files inside that
  // zip (upload_binding.py's _BindingState) has somewhere to resolve `{{downloaded_file_dir}}`
  // / `{{downloaded_file_N_dir}}` against. Absent entirely for a non-zip download.
  if (entry.extractedDir) {
    inputs.downloaded_file_dir = entry.extractedDir;
    inputs[`downloaded_file_${n}_dir`] = entry.extractedDir;
  }
};

module.exports = { openedInTab };
