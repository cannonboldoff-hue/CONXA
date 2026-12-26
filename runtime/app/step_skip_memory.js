"use strict";
// step_skip_memory.js — steps a person said to skip when their button is not on the page (a banner that does not
// always show), kept per workflow on this computer (<data>/skips/<workspace>/<workflow>.json). An entry is
// {step_key, name}: which step, and the recorded name of what it clicks, so a rebuilt step is asked about again.
// A published workflow carries the same shape in its manifest (skippable_steps). Owner, 2026-12-11.

const fs = require("fs");
const path = require("path");
const { ofVersion } = require("./popup_memory");

const MAX_KEEP = 50;
const safe = (s) => String(s || "_").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
const fileFor = (dataDir, workspaceId, slug) => path.join(dataDir, "skips", safe(workspaceId), `${safe(slug)}.json`);
const same = (a, b) => !!a && !!b && a.step_key === b.step_key && a.name === b.name;

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(value));
  fs.renameSync(file + ".tmp", file);
}

function load(dataDir, workspaceId, slug, version) {
  try {
    const got = JSON.parse(fs.readFileSync(fileFor(dataDir, workspaceId, slug), "utf8"));
    return ofVersion(Array.isArray(got) ? got : [], version);
  } catch (_) {
    return []; // none yet, or unreadable: the person is asked again, which is safe
  }
}

const has = (list, entry) => (Array.isArray(list) ? list : []).some((e) => same(e, entry));

function remember(dataDir, workspaceId, slug, { step_key, name }, version) {
  const kept = load(dataDir, workspaceId, slug, version).filter((e) => e && e.step_key !== step_key);
  write(fileFor(dataDir, workspaceId, slug), [{ step_key, name, version }, ...kept].slice(0, MAX_KEEP));
}

/** Delete this computer's copy of skips the admin rejected or rolled back (sent by sync, each with an id).
 *  Each id acts once, so a person who says yes again later is remembered again. Returns how many went. */
function drop(dataDir, workspaceId, slug, turnedDown) {
  const file = fileFor(dataDir, workspaceId, slug);
  const seenFile = file.replace(/\.json$/, ".forgotten.json");
  let seen = [];
  try { seen = JSON.parse(fs.readFileSync(seenFile, "utf8")); } catch (_) {}
  const fresh = (Array.isArray(turnedDown) ? turnedDown : []).filter((t) => t && t.id && !seen.includes(t.id));
  if (!fresh.length) return 0;
  const had = load(dataDir, workspaceId, slug);
  const kept = had.filter((e) => !has(fresh, e));
  if (kept.length !== had.length) write(file, kept);
  write(seenFile, [...fresh.map((t) => t.id), ...seen].slice(0, 200));
  return had.length - kept.length;
}

module.exports = { load, has, remember, drop };
