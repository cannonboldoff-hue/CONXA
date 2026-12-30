"use strict";
// handover_recorder.js — records what a person does during a hand-over with the recorder's own page script (the app
// writes it to a file and names it in CONXA_RECORDER_BRIDGE), so it can become steps the way a recording does.
// It keeps the raw reports only. One thing it cannot describe, or a password or code, and nothing is kept.

const fs = require("fs");
const { evalOn } = require("../page/page_eval");
const pageScripts = require("../page_scripts");

const _open = new WeakMap(); // page -> the hand-over recording now, or null (a page's binding can be made only once)
const MAX_EVENTS = 200;
const SENT_WITHIN_MS = 2500; // shortcut: a page that sends later than this after a press is read as not sending; raise it when one does
// Codes and card details are never kept (owner, 2026-12-26). When unsure it counts as one: numbers, and one word that mixes
// letters and numbers. Such a value is seldom the same the next time, and the person is only asked again.
const PRIVATE_BOX = /\b(otp|totp|mfa|2fa|one time|pass ?code|verification|verify|security code|auth(entication)? code|code|cvv2?|cvc2?|csc|pin|card|cc|iban|account (no|number)|aadhaar|pan|ssn)\b/i;
const isPrivate = (payload) => {
  const { target = {} } = payload;
  const box = [target.label_text, target.name, target.id, target.placeholder, target.aria_label, target.title]
    .map((w) => String(w || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[^A-Za-z0-9]+/g, " ")).join(" | ");
  const value = String(payload.action.value || "").trim();
  return payload.private_box === true || PRIVATE_BOX.test(box) || /^\d{3,}$/.test(value.replace(/[\s.,+()/-]/g, ""))
    || (!/\s/.test(value) && /\d/.test(value) && /[a-z]/i.test(value) && value.replace(/[^a-z0-9]/gi, "").length <= 34)
    || (value.match(/\d/g) || []).length >= 12;
};

const bridge = () => {
  try { return fs.readFileSync(process.env.CONXA_RECORDER_BRIDGE || "", "utf8"); } catch (_) { return ""; }
};

/** The frames an action happened in, outermost first, as the recorder describes them. */
async function framesOf(frame) {
  const out = [];
  for (let f = frame; f && f.parentFrame(); f = f.parentFrame()) {
    const el = await f.frameElement();
    out.unshift({ url: f.url(), attrs: await evalOn(el, pageScripts.frameAttrs), rect: await evalOn(el, pageScripts.frameRect) });
  }
  return out;
}

/** Start recording on this page. Null when the app gave no recorder. */
async function start(page) {
  const script = bridge();
  if (!script || typeof page.exposeBinding !== "function") return null;
  const seen = { startedAt: Date.now(), events: [], waits: [], pressed: [], unusable: "", sent: false, done: false, lastAt: 0 };
  seen.settled = () => new Promise((r) => setTimeout(r, Math.max(0, seen.lastAt + SENT_WITHIN_MS - Date.now())));
  let digits = 0;
  const spoil = (why) => { seen.unusable = seen.unusable || why; };
  if (!_open.has(page)) {
    try {
      await page.exposeBinding("__skillReport", (source, payload) => {
        const now = _open.get(page);
        if (now) now.take(source, payload);
      });
    } catch (_) { return null; }
  }
  seen.take = (source, payload) => {
    if (!payload || typeof payload !== "object") return;
    if (payload._secret) return spoil("a password was typed");
    if (payload._gap || payload._no_tab) return spoil("something could not be described");
    if (payload._doc_copy || payload._arrival || payload._trace || payload._bridge_ready) return;
    if (payload.origin === "script") return; // the page did it, not the person
    const text = JSON.stringify(payload);
    if (text.includes("__conxa_handover_banner__")) return; // our own bar
    if (text.includes("{{REDACTED}}")) return spoil("a password was typed");
    if (payload.action) seen.pressed.push(payload); // kept in memory only: did the person do the step itself too?
    if (seen.done) return payload.action ? spoil("something was done after Done") : undefined;
    const typed = payload.action && typeof payload.action.value === "string" && !/^(select|click|dblclick)/.test(payload.action.action);
    if (typed && isPrivate(payload)) return spoil("a code or card detail was typed");
    if (typed && /^\w$/.test(payload.action.value) && ++digits >= 4) return spoil("a code or card detail was typed"); // one box per character
    if (payload.action) seen.lastAt = Date.now();
    if (seen.events.length >= MAX_EVENTS) return spoil("too much was done");
    const row = { payload, frames: [] };
    seen.events.push(row);
    const inside = source && source.frame && source.frame !== page.mainFrame();
    if (inside) seen.waits.push(framesOf(source.frame).then((f) => { row.frames = f; }).catch(() => spoil("its frame could not be described")));
  };
  const install = (frame) => evalOn(frame, String(script)).catch(() => {});
  const onRequest = (r) => {
    if (!/^(GET|HEAD|OPTIONS)$/i.test(r.method()) && /^(document|xhr|fetch)$/.test(r.resourceType())) seen.sent = true;
  };
  const spoiled = { popup: () => spoil("another tab opened"), download: () => spoil("a file was downloaded") };
  _open.set(page, seen);
  page.on("framenavigated", install);
  page.on("request", onRequest);
  // "dialog" and "filechooser" are not listened to: a listener changes what the browser does with them.
  for (const name of ["popup", "download"]) page.on(name, spoiled[name]);
  await Promise.all(page.frames().map(install));

  /** What was done so far, typing still being held included. */
  const read = async () => {
    await Promise.all(page.frames().map((f) => evalOn(f, "window.__skillFlush && (window.__skillFlush(), 1)").catch(() => {})));
    await new Promise((r) => setTimeout(r, 400)); // what each press did is reported within one watch tick
    await Promise.all(seen.waits);
    seen.done = true; // what was done is settled now; `sent` and `unusable` stay live until the person has answered
    seen.url = page.url();
    return seen;
  };
  const stop = () => {
    if (_open.get(page) === seen) _open.set(page, null);
    page.off("framenavigated", install);
    page.off("request", onRequest);
    for (const name of ["popup", "download"]) page.off(name, spoiled[name]);
  };
  return { read, stop, pressed: () => seen.pressed };
}

module.exports = { start };
