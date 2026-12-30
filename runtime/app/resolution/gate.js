"use strict";
// The pre-action GATE: visible, enabled, still and uncovered before acting.

const pageScripts = require("../page_scripts");
const { STALE_RE } = require("../recovery/recovery");
const { envNumber } = require("../run_config");
const { asObject } = require("../step_utils");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");

const GATE_ENABLED = process.env.CONXA_GATE !== "0";
const GATE_BUDGET_MS = envNumber("CONXA_GATE_BUDGET_MS", 600);

function isFileInputStep(step) {
  const s = asObject(step);
  const kind = String(s.type || "").toLowerCase();
  if (kind === "upload" || kind === "upload_intent") return true;
  const fp = asObject(asObject(s.identity_bundle).fingerprint);
  return String(fp.input_type || "").toLowerCase() === "file";
}

// Hover the nearest visible ancestors of a hidden element, one after another, until it shows. True when it did.
async function revealByHover(loc, budget) {
  try {
    const attached = await loc.waitFor({ state: "attached", timeout: 300 }).then(() => true, () => false);
    if (!attached) return false;
    const points = await evalOn(loc, pageScripts.revealHoverPoints, undefined, 1500);
    if (!Array.isArray(points) || !points.length) return false;
    const page = loc.page();
    for (const p of points) {
      await page.mouse.move(p.x, p.y);
      const shown = await loc.waitFor({ state: "visible", timeout: Math.min(budget, 900) }).then(() => true, () => false);
      if (shown) return true;
    }
  } catch (_) { /* a reveal that cannot be tried is just the original failure */ }
  return false;
}

// Phase 8: pre-action GATE — confirm the element is attached, visible, RAF-stable, and enabled
// before acting. Budget is confidence-adaptive (a high-confidence step gets a shorter wait).
// Best-effort: gate failures throw so the caller can try the next candidate / recovery.
async function gateLocator(loc, step) {
  if (!GATE_ENABLED) return;
  const conf = Number(asObject(step).confidence);
  const budget = Number.isFinite(conf) && conf >= 0.85
    ? Math.round(GATE_BUDGET_MS / 2)
    : GATE_BUDGET_MS;

  // Hidden <input type=file> is never visible (Drive keeps one at 0×0). Playwright's
  // setInputFiles is designed for that. Waiting for "visible" is a guaranteed miss.
  if (isFileInputStep(step)) {
    await loc.waitFor({ state: "attached", timeout: budget });
    return;
  }

  try {
    await loc.waitFor({ state: "visible", timeout: budget });
  } catch (err) {
    // Hidden until something is hovered (a menu item, a row's action buttons). The recording carries a hover only when
    // hover capture was on, so a replay can arrive here with nothing to reveal the target: do what a person does.
    if (!(await revealByHover(loc, budget))) throw err;
  }

  // RAF-stable: bounding box must be unchanged across two animation frames. EXEC-29 Guard A:
  // routed through evalOn/withDeadline rather than a bare loc.evaluate() — this call sits on
  // the hot path of every gated action, so a renderer stuck behind a native dialog (or any
  // other reason the page's JS thread stops responding) must surface as "not stable yet"
  // within GATE_BUDGET_MS, not hang the gate — and by extension the whole run — indefinitely.
  try {
    const stable = await evalOn(loc, pageScripts.rafStable, undefined, budget);
    if (!stable || stable === EVAL_TIMED_OUT) {
      await loc.waitFor({ state: "visible", timeout: budget }); // settle once more
    }
  } catch (_) {
    // evaluate may fail on detach — let the action path surface the real error.
  }

  // Enabled: reject disabled / aria-disabled controls.
  try {
    const disabled = await evalOn(loc, pageScripts.isDisabled, undefined, budget);
    if (disabled === EVAL_TIMED_OUT) return; // couldn't tell — don't block the action on it
    if (disabled) throw new Error("Element is disabled");
  } catch (err) {
    const msg = String((err && err.message) || "");
    // A detach here means the element vanished between the RAF-stability check and
    // this one — the caller must see that, not proceed to act on a stale locator.
    if (err && (/disabled/i.test(msg) || STALE_RE.test(msg.toLowerCase()))) throw err;
  }
}

module.exports = { gateLocator, isFileInputStep };
