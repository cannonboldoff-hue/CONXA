"use strict";
// The browser's own alert, confirm and prompt boxes: the shim, asking and dismissing.

const pageScripts = require("../page_scripts");
const { evalOn } = require("../page/page_eval");
const { POPUP_OWNERS } = require("./failures");
const { observeDialog } = require("./page_watch");
const { agentPopupPause } = require("./ask_person");

// BUILD-106 (1), owner rule 2026-11-21: a native OK/Cancel box (confirm/prompt) that no step of this workflow answers
// is always put to the MCP client; the runtime never presses either button itself. Its words go to the client as they
// are, never read for meaning. Never asked in a dry, loop, destructive or scheduled run, or when nobody can be asked:
// those keep today's fail-closed path. The box opened from this step's action, so the action already ran (`acted`).
function mayAskAboutBox(ctx, state, step, owner) {
  return !!ctx.answerPopups && !ctx.scheduled && !ctx.dryRun && step.destructive !== true
    && !(state.loopDepth > 0 || state.forkDepth > 0 || (owner && POPUP_OWNERS.has(owner.type)));
}

// Swaps the page's confirm() for the refusing one (page_scripts.armBoxShim) in every frame, or puts it back. A page that
// navigated lost it, so it is set again on every step; one that cannot be reached keeps the browser's own box.
async function setBoxShim(page, on, state, answer) {
  if (!on && !state.boxShim) return;
  state.boxShim = on;
  const fn = on ? pageScripts.armBoxShim : pageScripts.disarmBoxShim;
  await Promise.all(page.frames().map((f) => evalOn(f, fn, answer, 1500).catch(() => null)));
}

async function takeShimBoxes(page) {
  const all = await Promise.all(page.frames().map((f) => evalOn(f, pageScripts.takeBoxes, undefined, 1500).catch(() => null)));
  return all.flatMap((b) => (Array.isArray(b) ? b : []));
}

async function askAboutNativeQuestion(ctx, state, step, i, page, owner, queuedBefore, baseline = null) {
  // Only a box THIS step's action opened: one already open before it was left by a step that may not ask (a
  // destructive one), and asking here would get round that rule.
  if (queuedBefore > 0 || !mayAskAboutBox(ctx, state, step, owner)) return;
  if (ctx.hostOwned) {
    const boxes = await takeShimBoxes(page);
    if (boxes.length) {
      const probe = { native: true, shim: true, title: "confirm", text: String(boxes[0]), controls: [{ tag: "button", role: "button", name: "OK", text: "OK" }, { tag: "button", role: "button", name: "Cancel", text: "Cancel" }] };
      try {
        agentPopupPause(ctx, state, step, page, i, probe, { acted: true, baseline });
      } catch (e) {
        if (e && typeof e === "object") e.completionGate = true; // the action already ran: never recover into a re-run
        throw e;
      }
    }
  }
  const d = Array.isArray(ctx.dialogQueue) ? ctx.dialogQueue[0] : null;
  const type = d && typeof d.type === "function" ? d.type() : "";
  if (type !== "confirm" && type !== "prompt") return;
  try {
    agentPopupPause(ctx, state, step, page, i, await observeDialog(page, ctx), { acted: true, baseline });
  } catch (e) {
    if (e && typeof e === "object") e.completionGate = true; // the action already ran: never recover into a re-run
    throw e;
  }
}

// Closes every OK/Cancel box still waiting with Cancel, never OK. Only on the way out of a run that ends anyway (a
// stop, an answer that cannot be used, a wait nobody answered), so failure evidence never waits on an open box.
function dismissNativeQuestions(queue) {
  const done = [];
  if (!Array.isArray(queue)) return Promise.all(done);
  for (let k = queue.length - 1; k >= 0; k--) {
    const d = queue[k];
    const type = d && typeof d.type === "function" ? d.type() : "";
    if (type !== "confirm" && type !== "prompt") continue;
    queue.splice(k, 1);
    done.push(Promise.resolve().then(() => d.dismiss()).catch(() => {})); // already closed
  }
  return Promise.all(done);
}

module.exports = {
  mayAskAboutBox,
  setBoxShim,
  askAboutNativeQuestion,
  dismissNativeQuestions,
};
