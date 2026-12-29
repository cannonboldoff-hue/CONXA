"use strict";
// In-page: completion proof and reading or counting page text.

// Completion gate (completion.js) — what the page is showing right now that says "still working" or
// "it failed": visible busy indicators, and the text of status regions (role=status/alert/log, a
// polite/assertive live region, or a dialog such as an upload tray). A modal dialog is a question for the
// person and is left to dialogProbe, unless it is really a progress window (a progress bar, or text that says
// it is still working). Re-parsed standalone
// in the page realm like every function here, so it closes over nothing.
// Returns { busyCount, fullCount, regions: string[] } (at most 8 texts of 300 chars each). fullCount: indicators at 100%.
function completionProbe() {
  var busySel = '[aria-busy="true"], [role="progressbar"], progress, .spinner, .loading, .loader, [class*="spinner" i]';
  var regionSel = '[role="status"], [role="alert"], [role="log"], [aria-live]:not([aria-live="off"]), ' +
    '[role="dialog"]:not([aria-modal="true"]), [role="alertdialog"]:not([aria-modal="true"])';
  function visible(el) {
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    var cs = window.getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  }
  // Fully transparent, itself or through a parent: a finished loader many sites leave on the page (MD-39). Not when an
  // animation is changing that opacity: a loader that fades in late, or blinks, is still at work.
  function faded(el) {
    for (var n = el; n; n = n.parentElement) {
      if (parseFloat(window.getComputedStyle(n).opacity) !== 0) continue;
      var moving = (n.getAnimations ? n.getAnimations() : []).some(function (a) {
        return a.playState === "running" && a.effect && a.effect.getKeyframes().some(function (k) { return "opacity" in k; });
      });
      if (!moving) return true;
    }
    return false;
  }
  var busyCount = 0;
  var fullCount = 0;
  var bars = [];
  var busyWhat = "";
  var busy = document.querySelectorAll(busySel);
  for (var i = 0; i < busy.length; i++) {
    if (!visible(busy[i])) continue;
    var b = busy[i];
    // A bar at its maximum (100%) has finished moving: Drive's done tray keeps one on screen.
    var now = b.tagName === "PROGRESS" ? (b.hasAttribute("value") ? b.value : NaN)
      : parseFloat(b.getAttribute("aria-valuenow") || b.getAttribute("data-progress"));
    var max = b.tagName === "PROGRESS" ? b.max : parseFloat(b.getAttribute("aria-valuemax"));
    if (!(max > 0)) max = 100;
    // Transparent, but it says itself that work is going on (busy, or a bar not at its end): a site may fade a form
    // while it saves, or draw its own bar over the real one. It still counts. A native bar with no value is a moving one.
    var working = b.getAttribute("aria-busy") === "true" || (b.tagName === "PROGRESS" ? !(now >= max) : now < max);
    if (!working && faded(b)) continue;
    busyCount++;
    // What each indicator reads right now, so the gate can tell a bar that moves from one that only stays on screen.
    // An indeterminate <progress> (no value attribute) reads 0 through .value: it shows no number, so it records none.
    var own = b.tagName === "PROGRESS" && !b.hasAttribute("value") ? "" : b.value;
    bars.push(String(b.getAttribute("aria-valuenow") || b.getAttribute("data-progress") || own || ""));
    if (now >= max) fullCount++;
    if (!busyWhat) {
      var host = b.closest('[role="dialog"],[role="alertdialog"],[role="status"],[aria-live]');
      busyWhat = (b.tagName.toLowerCase() + (b.getAttribute("role") ? "[" + b.getAttribute("role") + "]" : "") +
        (host ? " in " + String(host.getAttribute("aria-label") || host.getAttribute("role") || host.tagName).slice(0, 60) : "")).slice(0, 120);
    }
  }
  var regions = [];
  var els = document.querySelectorAll(regionSel);
  for (var j = 0; j < els.length && regions.length < 8; j++) {
    if (!visible(els[j])) continue;
    var t = String(els[j].innerText || els[j].textContent || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (t && regions.indexOf(t) === -1) regions.push(t);
  }
  // A MODAL dialog is a question for the person (dialogProbe owns it), unless it is really a progress
  // window: one that holds a progress bar or says it is still working. Those are progress, and leaving
  // them out hid a modal "Uploading..." window from the gate entirely.
  var progressWords = /\b(uploading|processing|saving|sending|submitting|importing|exporting|converting|preparing|syncing|loading|in progress|please wait)\b|(^|[^\d.])\d{1,2}\s?%/i;
  var modals = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], dialog[open]');
  for (var k = 0; k < modals.length && regions.length < 8; k++) {
    if (!visible(modals[k])) continue;
    var mt = String(modals[k].innerText || modals[k].textContent || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!mt || regions.indexOf(mt) !== -1) continue;
    if (modals[k].querySelector('[role="progressbar"], progress, [aria-busy="true"]') || progressWords.test(mt)) regions.push(mt);
  }
  return { busyCount: busyCount, fullCount: fullCount, regions: regions, bars: bars.slice(0, 8).join("|"), busyWhat: busyWhat };
}

// How often `needle` is on the screen: the page's visible text, and what visible text boxes hold (a person reads a
// filled date box as "11/15/2026 on the screen", WF-2 Segment E). Only boxes a person types or reads text in: never a
// password, a hidden field, or a file picker (its value is the file name an upload check looks for elsewhere).
function countTextOccurrences(needle) {
  // Inside the function: it runs in the page on its own, so nothing outside it exists there.
  var _TEXT_BOX_TYPES = { "": 1, text: 1, search: 1, email: 1, url: 1, tel: 1, number: 1, date: 1, "datetime-local": 1, month: 1, week: 1, time: 1, textarea: 1 };
  var n = String(needle || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!n) return 0;
  var parts = [String((document.body && document.body.innerText) || "")];
  var fields = typeof document.querySelectorAll === "function" ? document.querySelectorAll("input, textarea") : [];
  for (var i = 0; i < fields.length; i++) {
    var el = fields[i];
    var type = String(el.type || "").toLowerCase();
    if (!_TEXT_BOX_TYPES[type] || el.offsetParent === null) continue;
    if (typeof el.value === "string" && el.value) parts.push(el.value);
  }
  var count = 0;
  for (var p = 0; p < parts.length; p++) {
    var hay = parts[p].replace(/\s+/g, " ").toLowerCase(); // a line break between two boxes reads as a space, as the recording's text does (BUG-30)
    for (var at = hay.indexOf(n); at !== -1; at = hay.indexOf(n, at + n.length)) count++;
  }
  return count;
}

// How often `needle` ends a line of the page's visible text (or a visible box's value), with at most closing
// punctuation after it: "Saved Carol" in "Saved Carol." but not in "Saved Carol Ann". For a check whose words end in
// the record the run acts on, where a longer look-alike record must not count.
// `{text, pageOnly: true}`: the page's text alone, never what a box holds (see countPageText).
function countTextEnding(needle) {
  var pageOnly = !!(needle && typeof needle === "object" && needle.pageOnly);
  var n = String((pageOnly ? needle.text : needle) || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!n) return 0;
  var parts = String((document.body && document.body.innerText) || "").split(/[\n\t]+/);
  var fields = !pageOnly && typeof document.querySelectorAll === "function" ? document.querySelectorAll("input, textarea") : [];
  for (var i = 0; i < fields.length; i++) {
    if (fields[i].offsetParent !== null && typeof fields[i].value === "string") parts.push(fields[i].value);
  }
  var count = 0;
  for (var p = 0; p < parts.length; p++) {
    var hay = parts[p].replace(/\s+/g, " ").trim().toLowerCase();
    for (var at = hay.indexOf(n); at !== -1; at = hay.indexOf(n, at + n.length)) {
      if (/^[\s.!?,;:)\]"'”]*$/.test(hay.slice(at + n.length))) count++;
    }
  }
  return count;
}

// How often `needle` is in the page's visible text only, never in what a text box holds. For "one more than before": a
// form's box holds the value before Save and the new row holds it after, so counting boxes made a saved row look like
// no change (WF-3 A, demoqa Web Tables).
function countPageText(needle) {
  var n = String(needle || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!n) return 0;
  var hay = String((document.body && document.body.innerText) || "").replace(/\s+/g, " ").toLowerCase();
  var count = 0;
  for (var at = hay.indexOf(n); at !== -1; at = hay.indexOf(n, at + n.length)) count++;
  return count;
}

// The page's visible text as one entry per line of text, each reduced to its words (lower case, letters and digits
// only), so a check can ask whether a line says all of some words however the page punctuates them. Page text only,
// never what a box holds. At most 400 lines of 60 words. Closes over nothing (re-parsed in the page).
function pageBlocks() {
  var out = [];
  var parts = String((document.body && document.body.innerText) || "").split(/[\n\t]+/);
  for (var i = 0; i < parts.length && out.length < 400; i++) {
    var w = parts[i].toLowerCase().match(/[\p{L}\p{N}]+/gu);
    if (!w) continue;
    var line = w.slice(0, 60).join(" ");
    if (out.indexOf(line) === -1) out.push(line);
  }
  return out;
}

// What countTextOccurrences reads, as text: the page's visible text, then what each visible text box holds (none when
// `pageOnly`). For a date check, which reads the dates in it on the runtime side (assertions.js::countDates).
function screenTexts(pageOnly) {
  var _TEXT_BOX_TYPES = { "": 1, text: 1, search: 1, email: 1, url: 1, tel: 1, number: 1, date: 1, "datetime-local": 1, month: 1, week: 1, time: 1, textarea: 1 };
  var parts = [String((document.body && document.body.innerText) || "")];
  var fields = !pageOnly && typeof document.querySelectorAll === "function" ? document.querySelectorAll("input, textarea") : [];
  for (var i = 0; i < fields.length; i++) {
    var el = fields[i];
    if (!_TEXT_BOX_TYPES[String(el.type || "").toLowerCase()] || el.offsetParent === null) continue;
    if (typeof el.value === "string" && el.value) parts.push(el.value);
  }
  return parts;
}

// Runs inside the page. The visible text, for the read_text action.
function visibleText(limit) {
  return String((document.body && document.body.innerText) || "").replace(/\n{3,}/g, "\n\n").slice(0, limit);
}

module.exports = { countTextEnding, countTextOccurrences, countPageText, pageBlocks, screenTexts, completionProbe, visibleText };
