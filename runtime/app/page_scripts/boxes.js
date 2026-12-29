"use strict";
// In-page: typed boxes, pre-filled controls, chosen files and the clipboard.

// Runs inside the page. The label of whatever has keyboard focus, so Enter cannot press a button the click rule
// would have refused.
function focusedLabel() {
  const el = document.activeElement;
  if (!el || el === document.body) return "";
  return String(el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("title") || "")
    .replace(/\s+/g, " ").trim().slice(0, 80);
}

function acceptsMultiple(el) {
  return el.multiple === true;
}

// The names of the files a file box holds now (null when it is not a file box).
function chosenFileNames(el) {
  return el && el.files ? Array.from(el.files).map((f) => f.name) : null;
}

function clipboardWrite(text) {
  return navigator.clipboard.writeText(text);
}

function clipboardRead() {
  return navigator.clipboard.readText();
}

// BUILD-110 (1): what a box shows right after the run typed into it (a box that formats as you type, "(555) 123-4567",
// shows that). Kept in the page itself, keyed by the element, so nothing the box holds ever leaves the page.
function noteTypedBox(el) {
  const tag = (el.tagName || "").toUpperCase();
  const v = tag === "INPUT" || tag === "TEXTAREA" ? el.value : el.isContentEditable ? el.innerText : null;
  if (v == null) return false;
  (globalThis.__conxaTypedBoxes = globalThis.__conxaTypedBoxes || new WeakMap()).set(el, String(v));
  return true;
}

// BUILD-110 (1): just before a form is sent, does the box still hold what the run typed? Compared here, in the page, so
// a secret box's value is never read out: only "same" or "different" comes back (null: not a box). Same when the box
// shows what it showed right after typing, or the typed text itself (spaces aside), or the same number written another
// way: a box that reformats when left ("1000" shows "$1,000.00"). Nothing but separators, a currency sign and trailing
// zero decimals is ignored, so a changed digit or a lost sign is still "different".
function typedBoxHolds(el, typed) {
  const tag = (el.tagName || "").toUpperCase();
  const v = tag === "INPUT" || tag === "TEXTAREA" ? el.value : el.isContentEditable ? el.innerText : null;
  if (v == null) return null;
  const norm = (s) => String(s).replace(/\s+/g, " ").trim();
  const number = (s) => {
    let t = norm(s).replace(/^([+-]?)\s*\p{Sc}\s*/u, "$1").replace(/\s*\p{Sc}$/u, "");
    // "1,000.50" (also "1 000.50", "1'000.50", "1,00,000"), or "1.000,50" where the decimal comma settles the dots.
    if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
    else if (/^[+-]?(\d{1,3}([, ']\d{3})+|\d{1,2}(,\d{2})*,\d{3}|\d+)(\.\d+)?$/.test(t)) t = t.replace(/[, ']/g, "");
    else return null;
    return t.includes(".") ? t.replace(/0+$/, "").replace(/\.$/, "") : t;
  };
  const kept = globalThis.__conxaTypedBoxes ? globalThis.__conxaTypedBoxes.get(el) : undefined;
  if (String(v) === kept || norm(v) === norm(typed)) return "same";
  const asNumber = number(typed);
  return asNumber !== null && number(v) === asNumber ? "same" : "different";
}

// EZ-87: the words a dropdown shows. Mirrors recorder/bridge.js::_shownValue: change both together.
// selectOptionLabels: a <select>'s option words in order, null for anything else.
function shownValue(el) {
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const tag = el.tagName.toLowerCase();
  if (tag === "select") {
    return el.multiple || !el.value || !el.selectedOptions[0] ? "" : clean(el.selectedOptions[0].textContent);
  }
  if (el.hasAttribute("data-placeholder")) return "";
  // A button that opens a list and is named "Caption: value" shows the value in its name.
  if (tag === "button" && el.getAttribute("role") !== "combobox") {
    const named = /^[^:]{1,40}:\s+(.+)$/.exec(el.getAttribute("aria-label") || "");
    return named ? clean(named[1]) : "";
  }
  if (tag === "input" && el.value) return clean(el.value);
  const skip = new Set(String(el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
  const unread = 'label,input,button,svg,script,style,[aria-hidden="true"],[aria-live],[role="log"],[role="status"],[role="listbox"]';
  const read = (node) => {
    let out = "";
    for (const c of node.childNodes) {
      if (c.nodeType === 3) out += c.nodeValue;
      else if (c.nodeType === 1 && !skip.has(c.id) && !c.matches(unread) && getComputedStyle(c).display !== "none") out += " " + read(c);
    }
    return out;
  };
  if (tag !== "input") return clean(read(el));
  let node = el.parentElement;
  for (let depth = 0; node && depth < 3; depth++, node = node.parentElement) {
    const fields = node.querySelectorAll('input:not([type="hidden"]):not([aria-hidden="true"]),select,textarea,[role="combobox"]');
    if (node.matches('form,label,[role="dialog"]') || fields.length > 1) return "";
    const text = clean(read(node));
    if (text) return text;
  }
  return "";
}

// Can keys typed now land as text? In `el`, or with `focused` in whatever holds the focus in its document.
function isTextBox(el, focused) {
  if (focused) {
    el = el.ownerDocument.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  }
  if (!el || el.readOnly || el.disabled) return false;
  if (el.tagName === "TEXTAREA") return true;
  return el.tagName === "INPUT" && !/^(button|submit|reset|image|checkbox|radio|file|range|color|hidden|password)$/.test(el.type);
}

// Marks where a date was put: the box that holds the focus as keys are sent (`focused`), else `el`, the day pressed.
// popupCopyValue reads only a copy so marked.
function markDateSource(el, focused) {
  const doc = el.ownerDocument;
  for (const old of doc.querySelectorAll("[data-conxa-date]")) old.removeAttribute("data-conxa-date");
  let at = el;
  if (focused) {
    at = doc.activeElement;
    while (at && at.shadowRoot && at.shadowRoot.activeElement) at = at.shadowRoot.activeElement;
  }
  if (at && at.setAttribute) at.setAttribute("data-conxa-date", focused ? "typed" : "day");
}

// What the popup's own copy of the date box `el` shows: the one visible box with the same label in an open dialog, or null.
// Only a copy the keys went into, or one in the dialog of the day pressed (markDateSource): another dialog's box with the
// same label proves nothing. The rule is the recorder's (recorder/bridge.js::_popupCopyOf).
function popupCopyValue(el) {
  const label = (n) => (n.getAttribute("aria-label") || n.getAttribute("placeholder") || n.getAttribute("name") || "").trim();
  if (!label(el)) return null;
  const same = Array.from(el.ownerDocument.querySelectorAll('[role="dialog"] input, [role="dialog"] textarea'))
    .filter((n) => n !== el && label(n) === label(el) && n.getClientRects().length && !n.closest('[role="dialog"]').contains(el));
  if (same.length !== 1) return null;
  const copy = same[0];
  const ok = copy.getAttribute("data-conxa-date") === "typed" || !!copy.closest('[role="dialog"]').querySelector('[data-conxa-date="day"]');
  return ok ? String(copy.value) : null;
}

// A box with no size of its own can still be open (its children are position:fixed); one squashed shut, with no size
// and clipping what it holds, is not. Called only for boxes that have no size themselves.
function anyBoxHoldsShown(boxes) {
  return boxes.some((box) => {
    const clips = getComputedStyle(box).overflow !== "visible";
    return Array.from(box.querySelectorAll("*")).some((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility === "visible" && (!clips || style.position === "fixed");
    });
  });
}

module.exports = {
  anyBoxHoldsShown,
  shownValue,
  isTextBox,
  popupCopyValue,
  markDateSource,
  focusedLabel,
  acceptsMultiple,
  chosenFileNames,
  clipboardWrite,
  clipboardRead,
  noteTypedBox,
  typedBoxHolds,
};
