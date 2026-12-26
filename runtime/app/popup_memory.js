"use strict";
// popup_memory.js — how a person answered a popup nobody recorded, kept per workflow on this computer
// (<data>/popups/<workspace>/<workflow>.json). The next run answers it the same way, a scheduled run too.
// An answer is {signature, choice, fills}: which popup, the button pressed, and any text typed into it. A popup with a
// password box is never remembered. A published workflow carries the same shape in its manifest (popup_answers).

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const fork = require("./fork");

const MAX_KEEP = 50;
const safe = (s) => String(s || "_").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
const fileFor = (dataDir, workspaceId, slug) => path.join(dataDir, "popups", safe(workspaceId), `${safe(slug)}.json`);
const words = (list) => (Array.isArray(list) ? list : []).map(fork.norm).filter(Boolean).sort().join("|");

function signatureOf(probe) {
  const fields = probe && Array.isArray(probe.fields) ? probe.fields : []; // a popup the site did not mark has no list of its boxes
  return {
    title: fork.valueFreeTitle(probe && probe.title),
    button_labels: fork.probeLabelsRaw(probe),
    field_labels: fields.map((f) => f.label),
    message_tokens: fork.messageTokens(probe && probe.text),
    // Everything the popup says, numbers and names included, as a fingerprint: the words themselves are never kept.
    // `print` is all of it (dismiss_patterns.js::printed); `text` is only its start.
    exact: crypto.createHash("sha256").update(JSON.stringify([
      squeeze(probe && probe.title), (probe && probe.print) || squeeze(probe && probe.text), fork.probeLabelsRaw(probe).map(squeeze),
      fields.map((f) => squeeze(f.label))])).digest("hex"),
  };
}
const squeeze = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();

// The same popup, word for word: title, text, buttons, boxes and every number (owner, 2026-12-26). An answer kept before
// there was a fingerprint matches nothing, so the person is asked again.
function samePopup(a, b) {
  return !!a.exact && a.exact === b.exact && words(a.button_labels) === words(b.button_labels);
}

/** Is popup `now` still the one of `before`, whatever was ticked or typed in it since? */
function stillThere(now, before) {
  return now.title === before.title && words(now.button_labels) === words(before.button_labels);
}

/** What a memory holds for this version of the workflow: a newer released version starts afresh. */
const ofVersion = (list, version) => (version === undefined ? list : list.filter((e) => e && e.version === version));

/** The saved answer for the popup on screen, or null. Checked against the live popup every time. */
function match(answers, probe) {
  if (!probe || probe.native || probe.hasPassword || probe.otherFields) return null;
  const seen = signatureOf(probe);
  return (Array.isArray(answers) ? answers : []).find((a) => a && a.signature && typeof a.choice === "string"
    && samePopup(a.signature, seen)
    && seen.button_labels.some((l) => fork.norm(l) === fork.norm(a.choice))
    && fork.mayReplay(seen, a.choice)) || null;
}

function load(dataDir, workspaceId, slug, version) {
  try {
    const got = JSON.parse(fs.readFileSync(fileFor(dataDir, workspaceId, slug), "utf8"));
    return ofVersion(Array.isArray(got) ? got : [], version);
  } catch (_) {
    return []; // none yet, or unreadable: the person is asked again, which is safe
  }
}

/** Keep one answer (newest first, one per popup). Returns false for an answer that may never be replayed. */
function remember(dataDir, workspaceId, slug, { signature, choice, fills, version, often, step_key }) {
  if (!signature || !fork.mayReplay(signature, choice)) return false;
  const kept = load(dataDir, workspaceId, slug, version).filter((a) => !(a && a.signature && samePopup(a.signature, signature)));
  // `often: "always"` waits a few seconds for the popup at that step; anything else answers it only when it shows.
  kept.unshift({ signature, choice, fills: fills || {}, version, ...(often === "always" ? { often, step_key } : {}) });
  const file = fileFor(dataDir, workspaceId, slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(kept.slice(0, MAX_KEEP)));
  fs.renameSync(file + ".tmp", file);
  return true;
}

const sameAnswer = (a, b) => {
  const typed = (f) => JSON.stringify(Object.entries(f || {}).filter(([, v]) => v).map(([k, v]) => [k, String(v).slice(0, 500)]).sort());
  return !!(a && a.signature && b && b.signature) && samePopup(a.signature, b.signature)
    && fork.norm(a.choice) === fork.norm(b.choice) && typed(a.fills) === typed(b.fills);
};

/** Delete this computer's copy of answers the admin rejected or rolled back (sent by sync, each with an id).
 *  Each id acts once, so a person who answers that popup again later is remembered again. Returns how many went. */
function drop(dataDir, workspaceId, slug, turnedDown) {
  const file = fileFor(dataDir, workspaceId, slug);
  const seenFile = file.replace(/\.json$/, ".forgotten.json");
  let seen = [];
  try { seen = JSON.parse(fs.readFileSync(seenFile, "utf8")); } catch (_) {}
  const fresh = (Array.isArray(turnedDown) ? turnedDown : []).filter((t) => t && t.id && !seen.includes(t.id));
  if (!fresh.length) return 0;
  const had = load(dataDir, workspaceId, slug);
  const kept = had.filter((a) => !fresh.some((t) => sameAnswer(a, t)));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (kept.length !== had.length) {
    fs.writeFileSync(file + ".tmp", JSON.stringify(kept));
    fs.renameSync(file + ".tmp", file);
  }
  fs.writeFileSync(seenFile, JSON.stringify([...fresh.map((t) => t.id), ...seen].slice(0, 200)));
  return had.length - kept.length;
}

function forget(dataDir, workspaceId, slug) {
  try { fs.unlinkSync(fileFor(dataDir, workspaceId, slug)); } catch (_) {}
}

module.exports = { signatureOf, samePopup, stillThere, ofVersion, match, load, remember, drop, forget };
