"use strict";
/**
 * result_probes.js: the checks of a step's `validation.effect` that need time or a second look (Proof of Done).
 *
 *   url_stays          the step's own page moved to the address the recording landed on and stayed there.
 *   row_with_identity  the value the run entered appears on the page more often than before the action.
 *   value_equals       a field of an earlier step, read on a freshly opened copy of the page, still holds the value.
 *   new_text (typed)   words the person typed as "this is how I know it worked": one line of the page now says them all,
 *                      and no line did before the action. The page's own text, not only its status messages.
 *
 * Each answers "yes" | "no" | "cant_tell". They only read: a page address, the page's own text, or one field on a
 * separate tab that is closed again. Each answer must be one a step that did nothing could not have given, so every
 * baseline is taken from before the action, and anything that cannot be told apart from "nothing happened"
 * (the address already matched, a value too short to mean anything, a field that never loaded) is "cant_tell",
 * never "yes". `later_step` is not here: it can only be answered after the later step ran (run/prove.js).
 */
const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { interpolate } = require("../interpolate");
const { withFreshTab } = require("./fresh_look");
const { hasBasis } = require("./effect_probes");

const CANT = Object.freeze({ answer: "cant_tell" });
const MIN_VALUE_CHARS = 4; // a shorter value is on almost any page, so finding it proves nothing

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
// A check a proven test run showed to be dead no longer counts (same rule as effect_probes.evaluateChecks).
const isDead = (c) => c.calibrated === false && hasBasis(c);

/** The text a check wants found, filled in from this run's inputs; null when it is unset, unresolved or too short. */
function wantedValue(template, inputs) {
  const v = String(interpolate(String(template || ""), inputs) ?? "");
  return v.length >= MIN_VALUE_CHARS && !v.includes("{{") ? v : null;
}

/** The first of a check's candidate values (`keys`, nearest typed first, else `key`) long enough to mean something. A
 *  form's nearest value can be short ("QA") while another field of the same entry identifies it ("e5@acme.io"). */
function wantedIdentity(probe, inputs) {
  const keys = Array.isArray(probe && probe.keys) && probe.keys.length ? probe.keys : [probe && probe.key];
  for (const k of keys) {
    const v = wantedValue(k, inputs);
    if (v) return v;
  }
  return null;
}

/** "Moved to the landed address and stayed": needs an address that did NOT match before the action. */
async function urlStays(check, nb, { maxMs = 3000, settleMs = 600, pollMs = 200 } = {}) {
  const page = nb && nb.page;
  const before = nb && typeof nb.urlBefore === "function" ? nb.urlBefore() : null;
  let re = null;
  try { re = new RegExp(String((check.probe && check.probe.pattern) || "")); } catch (_) { return CANT; }
  if (!page || !before || !check.probe.pattern) return CANT;
  if (re.test(before)) return CANT; // already on that address: staying there proves nothing
  const now = () => { try { return String(page.url()); } catch (_) { return ""; } };
  const deadline = Date.now() + maxMs;
  for (;;) {
    if (re.test(now())) {
      await sleep(settleMs);
      return re.test(now()) ? { answer: "yes" } : { answer: "no" }; // bounced back to a form or a sign-in
    }
    if (Date.now() >= deadline) return { answer: "no" };
    await sleep(pollMs);
  }
}

/** "The item is on the page one more time than before" (or, for a delete, fewer times): `notebook.nameCountBefore` was
 *  counted before the action. */
async function rowWithIdentity(check, { notebook, inputs }, { maxMs = 4000, pollMs = 400 } = {}) {
  const want = wantedIdentity(check.probe, inputs);
  const before = notebook && notebook.nameCountBefore;
  if (!want || !notebook || !notebook.page || typeof before !== "number") return CANT;
  // A negative delta is a delete: the row's text shows that many times fewer. Nothing happening answers "no" either way.
  const delta = Math.trunc(Number(check.probe.delta)) || 1;
  const deadline = Date.now() + maxMs;
  for (;;) {
    const n = await evalOn(notebook.page, pageScripts.countPageText, want, 3000);
    if (typeof n === "number" && (delta < 0 ? before > 0 && n <= before + delta : n >= before + delta)) return { answer: "yes" };
    if (Date.now() >= deadline) return { answer: "no" };
    await sleep(pollMs);
  }
}

/** "The field still holds the value after the page is opened again". Never reads a password field. */
async function valueEquals(check, { notebook, steps, inputs, registry, resolve }, { maxMs = 8000, pollMs = 500 } = {}) {
  const want = wantedValue(check.probe && check.probe.value, inputs);
  const fillStep = (steps || []).find((s) => s && s.source_step_key && s.source_step_key === (check.probe && check.probe.field_step));
  if (!want || !fillStep || !notebook || !notebook.page || typeof resolve !== "function") return CANT;
  const expected = norm(want);
  return withFreshTab(notebook.page, registry, async (tab) => {
    const deadline = Date.now() + maxMs;
    let read = false;
    for (;;) {
      try {
        const loc = await resolve(tab, fillStep, inputs);
        const type = await loc.getAttribute("type", { timeout: 1500 }).catch(() => null);
        if (String(type || "").toLowerCase() === "password") return CANT;
        const raw = await evalOn(loc, pageScripts.readFieldValue, undefined, 1500);
        if (raw === EVAL_TIMED_OUT || typeof raw !== "string") throw new Error("not a field"); // a rich-text box answers too
        const actual = norm(raw);
        read = true;
        if (actual === expected || actual.includes(expected)) return { answer: "yes" };
      } catch (_) { /* the page may not have loaded the field yet */ }
      if (Date.now() >= deadline) return read ? { answer: "no" } : CANT; // never read it at all: not a "no"
      await sleep(pollMs);
    }
  });
}

/** The page's text, line by line (each line reduced to its words), in every frame. Null when no frame could be read. */
async function readBlocks(page) {
  if (!page) return null;
  const frames = typeof page.frames === "function" ? page.frames().slice(0, 12) : [page];
  let all = null;
  for (const f of frames) {
    const b = await evalOn(f, pageScripts.pageBlocks, undefined, 2000).catch(() => null);
    if (Array.isArray(b)) all = (all || []).concat(b);
  }
  return all;
}

/** The checks whose words the person typed: they can sit anywhere on the page, so the run reads the page for them. */
const typedCheck = (c) => !!c && !!c.probe && c.probe.type === "new_text" && c.source === "typed" && !isDead(c);
const hasTypedWords = (effect) => !!effect && Array.isArray(effect.checks) && effect.checks.some(typedCheck);

/** "A line of the page says these words now, and none did before the action": `notebook.blocksBefore` was read before
 *  it. Already there before (or never read) cannot tell the action from nothing; never read afterwards is not a "no". */
async function typedWords(check, { notebook }, { maxMs = 3000, pollMs = 400 } = {}) {
  const want = [...new Set(((check.probe && check.probe.words) || []).map((w) => String(w).toLowerCase()).filter(Boolean))];
  const before = notebook && notebook.blocksBefore;
  if (!want.length || !notebook || !notebook.page || !Array.isArray(before)) return CANT;
  const says = (lines) => lines.some((l) => { const have = new Set(l.split(" ")); return want.every((w) => have.has(w)); });
  if (says(before)) return CANT;
  const deadline = Date.now() + maxMs;
  let read = false;
  for (;;) {
    const now = await readBlocks(notebook.page);
    if (Array.isArray(now)) { read = true; if (says(now)) return { answer: "yes" }; }
    if (Date.now() >= deadline) return read ? { answer: "no" } : CANT;
    await sleep(pollMs);
  }
}

/**
 * Every look this effect asks for, as `{ [check id]: {answer} }`. Never throws: a look that fails is "cant_tell".
 * @param {object} effect  the step's validation.effect
 * @param {{notebook: object|null, steps?: object[], inputs?: object, registry?: object, resolve?: Function}} ctx
 */
async function runLooks(effect, ctx) {
  const out = {};
  if (!effect || !ctx || !ctx.notebook) return out;
  for (const c of effect.checks || []) {
    if (!c || !c.id || !c.probe || isDead(c)) continue;
    try {
      if (c.probe.type === "url_stays") out[c.id] = await urlStays(c, ctx.notebook);
      else if (c.probe.type === "row_with_identity") out[c.id] = await rowWithIdentity(c, ctx);
      else if (c.probe.type === "value_equals") out[c.id] = await valueEquals(c, ctx);
      else if (typedCheck(c)) out[c.id] = await typedWords(c, ctx);
    } catch (_) {
      out[c.id] = CANT;
    }
  }
  return out;
}

const WORDS_MAX_MS = 10000; // Salesforce showed "Lead was created" up to 5 s after the save

/**
 * Keep reading the page for the words a step's `new_text` checks expect: a success message can come seconds after the
 * action. `until()` asks the step's checks again and ends the watch (the words came, or the app showed a failure);
 * `stop()` ends it unanswered. Only reads. False when no check looks for words, so nothing was watched.
 */
async function watchForWords(effect, notebook, { looks, until, stop, maxMs = WORDS_MAX_MS, pollMs = 250 }) {
  const wanted = (effect.checks || []).filter((c) => c && c.probe && c.probe.type === "new_text" && !isDead(c));
  if (!wanted.length) return false;
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline && !stop()) {
    await sleep(pollMs);
    await notebook.sample().catch(() => null); // what is new on the page is kept by the notebook
    for (const c of wanted) {
      if (typedCheck(c) && looks && looks[c.id] && looks[c.id].answer === "no") looks[c.id] = await typedWords(c, { notebook }, { maxMs: 0 }).then((r) => (r.answer === "yes" ? r : looks[c.id]), () => looks[c.id]);
    }
    if (until()) break;
  }
  return true;
}

module.exports = { runLooks, watchForWords, urlStays, rowWithIdentity, valueEquals, typedWords, readBlocks, hasTypedWords, wantedValue, wantedIdentity, MIN_VALUE_CHARS };
