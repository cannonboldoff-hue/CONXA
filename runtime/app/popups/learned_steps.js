"use strict";
// learned_steps.js — what a person did by hand when a run met something that was not recorded (owner, 2026-12-26), kept
// per workflow on this computer (<data>/learned/<workspace>/<workflow>.json) and repeated on later runs.
// The run only saves the raw recording (<workflow>.pending/). The app turns it into steps with the recorder's and
// compiler's own code (conxa_compile/learned_steps.py), so nothing here ever writes a selector.
// An entry is {id, version, often, step_key, signature, steps}: `signature` names a popup, word for word; an entry
// without one stands in for that step when its element is not on the page. A released workflow carries the same shape in
// its manifest (learned_steps).

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { samePopup, ofVersion } = require("./popup_memory");

const safe = (s) => String(s || "_").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
const fileFor = (dataDir, workspaceId, slug) => path.join(dataDir, "learned", safe(workspaceId), `${safe(slug)}.json`);
// Mirrors conxa_core/learned_steps.py::TYPES: plain things a person does on a page.
const TYPES = new Set(["click", "dblclick", "focus", "date_pick", "type", "fill", "select", "select_option", "set_radio", "set_checkbox", "check", "uncheck", "press_key", "hover", "scroll", "frame_enter", "frame_exit"]);

function load(dataDir, workspaceId, slug, version) {
  try {
    const got = JSON.parse(fs.readFileSync(fileFor(dataDir, workspaceId, slug), "utf8"));
    return ofVersion(Array.isArray(got) ? got : [], version);
  } catch (_) {
    return []; // none yet, or unreadable: the person is asked again, which is safe
  }
}

/** Only entries made of plain page actions. */
const usable = (list) => list.filter((e) => e && e.id && e.step_key && Array.isArray(e.steps) && e.steps.length
  && e.steps.every((s) => s && TYPES.has(s.type)));

const forPopup = (list, signature) => (Array.isArray(list) ? list : []).find((e) => e.signature && signature && samePopup(e.signature, signature)) || null;
const forStep = (list, stepKey) => (Array.isArray(list) ? list : []).find((e) => !e.signature && e.step_key === stepKey) || null;

/** Keep the raw recording for the app to turn into steps. Written whole or not at all. */
function savePending(dataDir, workspaceId, slug, seen) {
  const dir = fileFor(dataDir, workspaceId, slug).replace(/\.json$/, ".pending");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${crypto.randomBytes(4).toString("hex")}.json`);
  fs.writeFileSync(file + ".tmp", JSON.stringify({ ...seen, workspace_id: workspaceId, skill: slug }));
  fs.renameSync(file + ".tmp", file);
}

/** Delete this computer's copy of what the admin rejected or rolled back (sent by sync; an entry's id is its own). */
function drop(dataDir, workspaceId, slug, turnedDown) {
  const gone = new Set((Array.isArray(turnedDown) ? turnedDown : []).map((t) => t && t.id).filter(Boolean));
  const had = load(dataDir, workspaceId, slug);
  const kept = had.filter((e) => !(e && gone.has(e.id)));
  if (kept.length === had.length) return 0;
  const file = fileFor(dataDir, workspaceId, slug);
  fs.writeFileSync(file + ".tmp", JSON.stringify(kept));
  fs.renameSync(file + ".tmp", file);
  return had.length - kept.length;
}

module.exports = { load, usable, forPopup, forStep, savePending, drop };
