"use strict";
// Which live page a step runs on, and waiting for it to load.

const { resolveStepPage, stepInheritsPage } = require("../../page/tabs");
const { PAGE_LOAD_TIMEOUT_MS } = require("../../run_config");
const { stepFailure } = require("../failures");
const { waitForPageLoad } = require("../page_watch");

async function openStepPage(s) {
  const { ctx, state, i, frame, step } = s;
  // Resolve which live page this step runs on. Never falls back to the previous step's page
  // on a miss (see resolveStepPage) — a same-looking element on the wrong tab is worse than
  // a clean failure here. Exception: a tab_open/tab_switch/popup marker that carries no `tab`
  // block names no tab at all (a recorder mis-stamp, e.g. a popup event attributed to the
  // page that was active when the event drained rather than the page that fired it) — treating
  // that as "go to tab_0" bounces execution back to wherever it started. Since these steps are
  // no-ops (see NOOP marker handlers in handlers/plan_steps.js) and every real step still resolves its own tab
  // independently, simply staying on the current page is always safe here.
  let page;
  if (state.hasExecutedStep && state.prevPage && stepInheritsPage(step)) {
    page = state.prevPage;
  } else {
    try {
      // prevPage gates tabs.js's settle-on-page-switch: a step that moves execution to a
      // different page (including back to the initial page) gets a load wait and, under
      // watch mode, a bringToFront — without it the return leg of A→B→A replays invisibly
      // against a background tab.
      page = await resolveStepPage(ctx.tabs, step, { watch: ctx.watch, loadTimeoutMs: PAGE_LOAD_TIMEOUT_MS, prevPage: state.prevPage, onPhase: ctx.onPhase });
    } catch (tabErr) {
      ctx.tracker.emit("step_fail", { si: i, fc: "tab_not_found" });
      throw stepFailure(step, i, tabErr, null, state.warnings);
    }
  }

  frame.page = page;
  // A frame or tab marker in between is not a step on the page: the page opened before it is still the one loading.
  if (!/^(frame_enter|frame_exit|tab_open|tab_switch|popup)$/.test(state.prevStepType)) {
    state.openedPage = /^(navigate|browser_back|browser_forward)$/.test(state.prevStepType);
  }
  step._after_navigate = !!state.openedPage;
  if (state.hasExecutedStep && page === state.prevPage) await waitForPageLoad(page, state.prevStepType);
  s.page = page;
}

module.exports = {
  openStepPage,
};
