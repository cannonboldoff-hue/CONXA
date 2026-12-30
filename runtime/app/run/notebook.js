"use strict";
// The run's evidence notebook: tabs watched, opened, closed and what was sent.

const evidence = require("../proof/evidence");

// The pages this run owns (never the whole browser context: a borrowed host browser also holds other
// runs' views, and another run's refusal must not fail this one).
function runPages(ctx) {
  const t = ctx.tabs;
  if (!t) return [];
  return [...new Set([...(t.pages ? t.pages.values() : []), ...(t.bound || []), ...(t.pendingPages || [])])];
}

// Called at the start of every step: the run's background endpoints are learned from the steps that came before.
function noteBackground(ctx) {
  try {
    if (!ctx.ambient) ctx.ambient = evidence.ambientWatcher({ pagesOf: () => runPages(ctx) });
    ctx.ambient.refresh();
  } catch (_) { /* evidence, never a reason to fail a step */ }
}

async function openNotebook(ctx, page, baseline = null, fileName = null) {
  closeNotebook(ctx);
  try {
    ctx.notebook = await evidence.open({
      page, pagesOf: () => runPages(ctx), ...(baseline ? { baseline } : {}), ...(fileName ? { fileName } : {}),
      ...(ctx.ambient ? { ambientKeys: ctx.ambient.keys } : {}),
    });
    return ctx.notebook;
  } catch (_) {
    ctx.notebook = null; // the notebook is evidence, never a reason to fail a step: the gate reads the page alone
    return null;
  }
}

// Counts, once per notebook, an action that sent data to the app: a data-changing request that is not the page's own
// background traffic, or a form posted to this site. Read before the notebook stops listening.
function noteSentData(ctx, nb) {
  if (!nb || nb.sentCounted) return;
  try {
    const sent = nb.mutationStarted() || nb.entries().some((e) => e.rt === "document" && !["GET", "HEAD", "OPTIONS"].includes(e.m) && !e.xs);
    if (!sent) return;
    nb.sentCounted = true;
    ctx.sentDataCount = (ctx.sentDataCount || 0) + 1;
  } catch (_) { /* evidence, never a reason to fail a step */ }
}

function closeNotebook(ctx, only = null) {
  const nb = only || ctx.notebook;
  if (!nb) return;
  noteSentData(ctx, nb);
  try { nb.close(); } catch (_) { /* already closed */ }
  if (ctx.notebook === nb) ctx.notebook = null;
}

module.exports = {
  noteBackground,
  openNotebook,
  noteSentData,
  closeNotebook,
};
