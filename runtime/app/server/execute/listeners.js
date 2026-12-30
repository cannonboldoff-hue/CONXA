"use strict";
// The run's page listeners: diagnostics, downloads, native boxes and newly opened tabs, and taking them off again.

const path = require("path");
const fs = require("fs");
const pageStatus = require("../../page/page_status");
const hostBrowser = require("../../host_browser");
const { DOWNLOAD_WAIT_TIMEOUT_MS } = require("../../run_config");
const { uniqueDownloadName, sweepOldRuns, extractZipOnce } = require("../../run");
const { pageListeners } = require("../../page/tabs");
const { CONXA_DATA_DIR } = require("../settings");

function attachListeners(r) {
  const runtimeLog = { consoleErrors: [], pageErrors: [], failedRequests: [] };
  // Isolated per-run workspace, not the OS Downloads folder and not CONXA_DIR (that's the
  // read-only install dir — see the header comment in server/settings.js). sweepOldRuns() clears stale
  // sibling run dirs before this one is created, so cleanup happens on every execution
  // regardless of how the *previous* run ended.
  const _runsBaseDir = path.join(CONXA_DATA_DIR, "runs");
  sweepOldRuns(_runsBaseDir, undefined, r.runId);
  r.downloadsDir = path.join(_runsBaseDir, r.runId);
  r.downloads = [];
  r.downloadSaves = [];
  r.downloadQueue = [];
  // A resumed popup pause brings the page's own OK/Cancel box it is answering (BUILD-106 (1)): the box is still
  // open on the parked page and its Dialog lives in the previous call's queue.
  r.dialogQueue = r.park && Array.isArray(r.park.dialogQueue) ? r.park.dialogQueue.splice(0) : [];

  const _takenNames = new Set();

  // Attach page diagnostic listeners — called on initial page and again after re-auth context rebuild.
  // (declared in server/execute.js, outside the try block, so catch{}'s cleanup calls can see it — see comment there.)
  r.attachPageListeners = pageListeners((pg, on) => {
    pageStatus.attach(pg); // EXEC-49: lets a failing step tell the app's own refusal (403, 429, 5xx) from a moved element
    on("console", msg => {
      if (["error", "warning"].includes(msg.type()) && runtimeLog.consoleErrors.length < 50)
        runtimeLog.consoleErrors.push({ type: msg.type(), text: msg.text() });
    });
    on("pageerror",     e  => { if (runtimeLog.pageErrors.length < 20) runtimeLog.pageErrors.push(e.message); });
    on("requestfailed", req => {
      if (runtimeLog.failedRequests.length < 30)
        runtimeLog.failedRequests.push({ url: req.url(), failure: req.failure()?.errorText });
    });
    on("download", (download) => {
      let resolveEntry;
      const entryPromise = new Promise(resolve => { resolveEntry = resolve; });
      r.downloadQueue.push(entryPromise);
      // Reserved synchronously, before the async save — see uniqueDownloadName (EXEC-11).
      const fname = uniqueDownloadName(download.suggestedFilename() || `download_${Date.now()}`, _takenNames);
      const savePromise = (async () => {
        fs.mkdirSync(r.downloadsDir, { recursive: true });
        const dest = path.join(r.downloadsDir, fname);
        // Under Execute the file never reaches Playwright — Execute's own browser saves it
        // (host_browser.js::saveDownload, EXEC-46).
        if (r.hostOwned) await hostBrowser.saveDownload({ runId: r.hostRunId, download, dest, timeoutMs: DOWNLOAD_WAIT_TIMEOUT_MS });
        else await download.saveAs(dest);
        // A file that landed empty is a failed download, not a finished one.
        if (fs.statSync(dest).size === 0) throw new Error("empty: the downloaded file is 0 bytes");
        r.downloads.push(dest);
        // Extraction happens here — at download time, unconditionally — not lazily when
        // some later upload step happens to resolve to a .zip path. Keeps replay symmetric
        // with recording (session.py::_on_download does the same) and lets the compiler's
        // {{downloaded_file_N_dir}} binding point at a folder that's already real by the
        // time any step needs it. See page/uploads.js::resolveUploadPaths for the upload-side half.
        const extractedDir = fname.toLowerCase().endsWith(".zip") ? extractZipOnce(dest) : null;
        resolveEntry({ filename: fname, path: dest, extractedDir });
      })().catch((e) => {
        // Keep the reason ("cancelled: ...", "interrupted: ...") — download_observed reports it.
        resolveEntry({ error: String((e && e.message) || e).slice(0, 300) });
      });
      r.downloadSaves.push(savePromise);
    });
    // dialog_accept/dialog_dismiss steps (handlers/dialogs.js) drain this — without a listener here
    // Playwright silently auto-DISMISSES any native alert/confirm/prompt, which is the
    // opposite of what a recorded "accept" step expects.
    on("dialog", (dialog) => { r.dialogQueue.push(dialog); });
    // A recorded "File upload" menu click opens the OS picker. Listening here suppresses
    // that native dialog so the run cannot hang in watch mode; the compiled upload step
    // then setInputFiles on the hidden <input type=file>.
    on("filechooser", () => {});
  });

  // Taken over in one go, with nothing awaited between: a page with no dialog listener has its box answered for it.
  if (r.park && r.park.attachPageListeners) r.park.attachPageListeners.release().forEach(r.attachPageListeners);
  r.attachPageListeners(r.page);
  // A host panel keeps a transparent shield over the run's page so a stray click or hover is never taken for
  // a step; the panel adds it only when asked (handover.js lifts it for a hand-over and puts it back).
  if (r.hostOwned) hostBrowser.setInputOpen({ runId: r.hostRunId, open: false });
  // Multi-tab: a download (or console/page error) triggered from a tab other than the
  // initial one used to be invisible entirely — this listener was only ever attached to
  // `page`. Every tab opened during this run (site-opened or Ctrl+T — see tabs.js) now gets
  // the same diagnostics/download capture the initial tab has.
  r.context.on("page", r.attachPageListeners);
  // Feeds _openedTabs (declared in server/execute.js, outside its try block, so every exit path's
  // closeExtraTabs(_openedTabs, ...) call can see it). Never fires for `page` itself
  // (created via _context.newPage() before this listener attaches) or for a page from a
  // resumed park (opened in a prior call's closure) — only genuinely new tabs opened by
  // *this* run's steps land here. Named (not inline) so it — and _attachPageListeners — can
  // be removed with _context.off() at teardown; a cached/leased context outlives this one
  // call, and an un-removed listener would keep firing for whichever run leases it next.
  r.trackOpenedTab = (pg) => { r.openedTabs.add(pg); };
  r.context.on("page", r.trackOpenedTab);

  // Every non-parking exit path (success, cancelled, session-expired, non-parkable failure)
  // must remove this call's own listeners before returning — a cached/leased context can
  // outlive this call, and both listener functions close over this call's own
  // runtimeLog/_downloadQueue/_openedTabs, which must stop firing once this call is done. The
  // parking path deliberately skips this — it hands the closures to the park object instead
  // (see server/execute/end.js), so the NEXT call's resume can remove them at the right time.
  // (_detachContextListeners itself is declared in server/execute.js, outside the try block — see comment there.)
}

function detachContextListeners(r) {
  if (!r.context) return;
  // Neither is there yet when the browser is up but its first page did not open, and off() refuses a missing one (RT-23).
  if (r.attachPageListeners) r.context.off("page", r.attachPageListeners);
  if (r.trackOpenedTab) r.context.off("page", r.trackOpenedTab);
}

module.exports = { attachListeners, detachContextListeners };
