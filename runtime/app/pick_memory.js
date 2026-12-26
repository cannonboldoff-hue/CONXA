"use strict";
// pick_memory.js — which option a person chose when a pick fitted several, kept per workflow on this computer
// (<data>/picks/<workspace>/<workflow>.json). The next run uses it first, as an exact label, and says so in its result.
// It holds option labels the person already saw and chose, never a typed value from the site and never a secret.

const fs = require("fs");
const path = require("path");
const { normLabel: norm, droppedSymbols } = require("./choice");

const MAX_KEEP = 200;
const safe = (s) => String(s || "_").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
const keyOf = (stepKey, asked) => `${stepKey}|${droppedSymbols(asked)}${norm(asked)}`; // "Rh +" and "Rh -" keep their own answers
const fileFor = (dataDir, workspaceId, slug) => path.join(dataDir, "picks", safe(workspaceId), `${safe(slug)}.json`);

const VERSION = "__version"; // which version of the workflow these were chosen in: a newer one starts afresh

function load(dataDir, workspaceId, slug, version) {
  try {
    const got = JSON.parse(fs.readFileSync(fileFor(dataDir, workspaceId, slug), "utf8"));
    const ok = got && typeof got === "object" && !Array.isArray(got) && (version === undefined || got[VERSION] === version);
    return ok ? got : {};
  } catch (_) {
    return {}; // none yet, or unreadable: the person is asked again, which is safe
  }
}

function remember(dataDir, workspaceId, slug, stepKey, asked, label, version) {
  const kept = load(dataDir, workspaceId, slug, version);
  delete kept[VERSION];
  kept[keyOf(stepKey, asked)] = String(label);
  // An element's answer holds for every step that names that element, not only the one that was asked about.
  if (String(stepKey).endsWith("@element")) kept[keyOf("@element", asked)] = String(label);
  const keys = Object.keys(kept);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_KEEP))) delete kept[k];
  if (version !== undefined) kept[VERSION] = version;
  const file = fileFor(dataDir, workspaceId, slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(kept));
  fs.renameSync(file + ".tmp", file);
}

const recall = (kept, stepKey, asked) => (kept && (kept[keyOf(stepKey, asked)]
  || (String(stepKey).endsWith("@element") ? kept[keyOf("@element", asked)] : null))) || null;

/** Forget one saved pick (the person said it was wrong), or all of this workflow's. */
function forget(dataDir, workspaceId, slug) {
  try { fs.unlinkSync(fileFor(dataDir, workspaceId, slug)); } catch (_) {}
}

module.exports = { load, remember, recall, forget, keyOf };
