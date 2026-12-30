"use strict";
// In-page: page state, settle signatures, loading and faults.

// Cheap, deterministic snapshot of page shape used only to answer "did anything happen" for the
// state_changed assertion. No LLM, no DOM diffing — three counters compared before vs. after.
function preStepSignature(sel) {
  const text = document.body && document.body.innerText || "";
  return {
    textLen: text.length,
    // The lines that say something, without their numbers: a clock or a counter that moves on is the same line.
    lines: text.split("\n").map((l) => l.replace(/[0-9\s]+/g, " ").trim()).filter((l) => /\p{L}/u.test(l)).slice(0, 5000),
    interactiveCount: document.querySelectorAll(sel).length,
  };
}

// EXEC-37: settle-detection signature, extending preStepSignature with a total node count (a
// coarser churn signal than interactiveCount alone) and a busy-indicator count. Self-contained —
// no reference to any outer module scope — because this runs serialized into the page realm
// (see this file's "in-page" obfuscation-profile note at the top: no module-scope decoder var
// survives re-parsing there). Zero-arg by design so settle.js never needs to thread a selector
// arg through evalOn.
function settleSignature() {
  var interactiveSel = 'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="menuitem"], [role="option"]';
  var busySel = '[aria-busy="true"], [role="progressbar"], .spinner, .loading, .loader, [class*="spinner" i]';
  function isVisible(el) {
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    var cs = window.getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  }
  var busyCount = 0;
  var busyEls = document.querySelectorAll(busySel);
  for (var i = 0; i < busyEls.length; i++) {
    if (!isVisible(busyEls[i])) continue;
    // A loader a site ends by fading it out stays on the page, fully transparent (MD-39). One that says it is busy is busy.
    if (busyEls[i].getAttribute("aria-busy") === "true" || !busyEls[i].checkVisibility
      || busyEls[i].checkVisibility({ checkOpacity: true })) busyCount++;
  }
  return {
    textLen: (document.body && document.body.innerText || "").length,
    interactiveCount: document.querySelectorAll(interactiveSel).length,
    nodeCount: document.querySelectorAll("*").length,
    busyCount: busyCount,
  };
}

// EXEC-36: replay-side counterpart to recorder/session_payloads.py::_write_environment_sync's capture
// script — same field shape, evaluated against the LIVE page instead of the recording page, so
// env_match.js can compare the two. Self-contained for the same "in-page" reason as
// settleSignature above.
function environmentSignature() {
  var d = new Intl.DateTimeFormat().resolvedOptions();
  return {
    locale: navigator.language || "",
    timezone: d.timeZone || "",
    utc_offset_minutes: -new Date().getTimezoneOffset(),
    viewport: { w: window.innerWidth, h: window.innerHeight },
    device_pixel_ratio: window.devicePixelRatio || 1,
    date_format_sample: new Date(2026, 0, 31).toLocaleDateString(),
    platform: navigator.platform || "",
  };
}

// Page fingerprint used by recovery_park.js for change detection.
function pageFingerprint() {
  return {
    interactiveCount: document.querySelectorAll(
      'button, a[href], input, select, textarea, [role="button"], [role="link"]'
    ).length,
    text: (document.body && document.body.innerText || "").slice(0, 5000),
  };
}

// EXEC-49 — fault probe. What the app itself is saying is wrong right now: visible role=alert /
// aria-live=assertive regions, the message of a field marked aria-invalid, and whether the browser
// is offline. Deliberately NOT loose page text: a plain "Required" label is not evidence of a fault.
// Re-parsed standalone in the page realm like every function here, so it closes over nothing.
// Returns { offline, alerts: string[], invalid: string[] } (at most 4 of each, 200 chars each).
// `arg.typed`: the values this run put in (never passwords or other secrets). Refusals tied to a box holding one come
// back apart: `mine` when the page's markup ties them to it (any language counts), `near` when only their place does
// (plain lines in the box's own wrapper: only their words can count, fault_classify.js).
function faultProbe(arg) {
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
  };
  const alerts = [];
  for (const el of document.querySelectorAll('[role="alert"], [aria-live="assertive"]')) {
    if (alerts.length >= 4) break;
    if (!visible(el)) continue;
    const t = clean(el.innerText || el.textContent);
    if (t) alerts.push(t);
  }
  const invalid = [];
  // The field each message is about, by its label, so a refusal can name it (BUILD-107). `native`: the browser's own
  // words for a value it refused after the person tried to send the form.
  const fields = [];
  const nameOf = (el) => {
    if (!el) return "";
    const lab = el.labels && el.labels[0];
    return clean((lab && (lab.innerText || lab.textContent)) || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("name") || "").slice(0, 60);
  };
  for (const el of document.querySelectorAll('[aria-invalid="true"]')) {
    if (invalid.length >= 4) break;
    if (!visible(el)) continue;
    const ids = `${el.getAttribute("aria-errormessage") || ""} ${el.getAttribute("aria-describedby") || ""}`.split(/\s+/).filter(Boolean);
    const t = clean(ids.map((id) => document.getElementById(id)).filter(Boolean).map((n) => n.innerText || n.textContent).join(" "));
    if (t) { invalid.push(t); fields.push({ field: nameOf(el), text: t }); }
  }
  for (const el of document.querySelectorAll("input, select, textarea")) {
    if (fields.length >= 6) break;
    let refused = false;
    try { refused = el.matches(":user-invalid"); } catch (_) { refused = false; }
    if (!refused || !visible(el) || !el.validationMessage) continue;
    fields.push({ field: nameOf(el), text: clean(el.validationMessage), native: true });
  }
  // An error written next to a field but not linked to it: only its words can make it a fault (fault_classify.js).
  // Outside a form it counts only when it sits in the wrapper of exactly one field, never a page-wide banner.
  // The last selector: a "has-error" wrapper whose message class says only "help" (Salesforce, Bootstrap; T-UX-53).
  for (const el of document.querySelectorAll('[class*="error" i], [class*="invalid" i], [class*="has-error" i] [class*="help" i]')) {
    if (invalid.length >= 6) break;
    if (!visible(el) || el.querySelector("input, select, textarea, button")) continue;
    const beside = el.parentElement ? el.parentElement.querySelectorAll("input:not([type=hidden]), select, textarea") : [];
    if (!el.closest("form") && beside.length !== 1) continue;
    const t = clean(el.innerText || el.textContent);
    if (!t || t.length > 120 || invalid.includes(t)) continue;
    invalid.push(t);
    fields.push({ field: nameOf(beside[0]), text: t });
  }
  const mine = [];
  const near = [];
  const typed = new Set(((arg && arg.typed) || []).map((v) => clean(v).toLowerCase()).filter(Boolean));
  const boxes = typed.size ? Array.from(document.querySelectorAll("input:not([type=password]):not([type=hidden]), textarea, select"))
    .filter((el) => visible(el) && typed.has(clean(el.value).toLowerCase())) : [];
  const keep = (list, box, t) => {
    if (!t || t.length > 200 || typed.has(t.toLowerCase()) || list.includes(t) || list.length >= 12) return;
    list.push(t);
    if (box) fields.unshift({ field: nameOf(box), text: t }); // first, so this box is the one named
  };
  // A box's own wrapper: the widest parent (6 up at most) that holds no other field.
  const wrapOf = (box) => {
    let wrap = box;
    for (let i = 0; i < 6; i++) {
      const up = wrap.parentElement;
      if (!up || up === document.body || up.querySelectorAll("input:not([type=hidden]), select, textarea").length > 1) break;
      wrap = up;
    }
    return wrap;
  };
  const wraps = boxes.map((box) => [box, wrapOf(box)]);
  for (const [box, wrap] of wraps) {
    if (box.getAttribute("aria-invalid") === "true") {
      const ids = `${box.getAttribute("aria-errormessage") || ""} ${box.getAttribute("aria-describedby") || ""}`.split(/\s+/).filter(Boolean);
      keep(mine, box, clean(ids.map((id) => document.getElementById(id)).filter(Boolean).map((n) => n.innerText || n.textContent).join(" ")));
    }
    // shortcut: only "already taken" wording counts for these lines (fault_classify.js), so a fixed hint like "must be unique" still would; compare with the look before the step if it ever bites.
    if (wrap !== box && box.tagName !== "SELECT") for (const line of String(wrap.innerText || "").split("\n")) keep(near, box, clean(line));
  }
  if (boxes.length) {
    for (const el of document.querySelectorAll('[role="alert"], [aria-live="assertive"], [class*="error" i], [class*="invalid" i]')) {
      const home = el.closest('form, [role="dialog"]');
      if (!home || !boxes.some((b) => home.contains(b)) || !visible(el) || el.querySelector("input, select, textarea, button")) continue;
      const beside = wraps.find(([, w]) => w.contains(el));
      keep(mine, beside && beside[0], clean(el.innerText || el.textContent));
    }
  }
  // For the look after the plan's last step (fault_classify.js::wallAfter): did a refusal or a sign-in page appear?
  const invalidCount = Array.from(document.querySelectorAll('[aria-invalid="true"]')).filter(visible).length;
  const passwordBox = Array.from(document.querySelectorAll("input[type=password]")).some(visible);
  const top = Array.from(document.querySelectorAll("h1, h2")).find(visible);
  const heading = clean(`${document.title || ""} ${top ? top.innerText || top.textContent : ""}`);
  return { offline: navigator.onLine === false, alerts, invalid, mine, near, fields, invalidCount, passwordBox, heading };
}

// Page size as [width, height, devicePixelRatio].
function viewportSize() {
  return [window.innerWidth, window.innerHeight, window.devicePixelRatio, document.contentType];
}

// True while a shown list says it is still loading: aria-busy on it, in it or around it, or a line that only says so.
function listLoading(boxes) {
  return boxes.some((el) => el.getClientRects().length > 0 && (!!el.closest('[aria-busy="true"]') || !!el.querySelector('[aria-busy="true"]')
    || String(el.innerText || "").split("\n").some((l) => /^\s*(loading|searching)( more)?( results| suggestions| options)?\s*(\.*|\u2026)\s*$/i.test(l))));
}

module.exports = { listLoading, preStepSignature, settleSignature, environmentSignature, pageFingerprint, faultProbe, viewportSize };
