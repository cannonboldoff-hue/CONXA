"use strict";
// In-page: popups, overlays, ads and the browser's own prompt boxes.

// Outcome forks — what dialog (if any) is open right now. Queries the dialog elements directly
// instead of hit-testing like overlayProbe: a fork asks "is a decision dialog showing?" and a
// full-screen backdrop can sit on top of the dialog itself under elementFromPoint. Like every
// function in this file it is re-parsed standalone in the page realm, so it closes over nothing.
// Returns null when no visible dialog is open, else the topmost modal (or, with none, the last
// dialog in DOM order) as { title, text, controls: [{ tag, role, name, text, testid, id }],
// hasFields, modal, live, progress }.
function dialogProbe(full) {
  const SEL = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = window.getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  }
  const dialogs = Array.from(document.querySelectorAll(SEL)).filter(visible);
  if (!dialogs.length) return null;
  // A modal blocks the page; a non-modal panel (an upload tray, a toast built as a dialog) does not.
  // Prefer the topmost modal so a late-appended tray can't shadow the real question.
  const isModal = (el) => {
    if (el.getAttribute("aria-modal") === "true") return true;
    try { return el.tagName === "DIALOG" && el.matches(":modal"); } catch (_) { return false; }
  };
  const modals = dialogs.filter(isModal);
  const dlg = (modals.length ? modals : dialogs).slice(-1)[0];
  let title = "";
  const labelledBy = dlg.getAttribute("aria-labelledby");
  if (labelledBy) {
    const t = document.getElementById(labelledBy.split(/\s+/)[0]);
    if (t) title = clean(t.textContent);
  }
  if (!title) title = clean(dlg.getAttribute("aria-label"));
  if (!title) {
    const h = dlg.querySelector("h1,h2,h3,h4,[role=heading]");
    if (h) title = clean(h.textContent);
  }
  const controls = Array.from(dlg.querySelectorAll('button,[role="button"],input[type="button"],input[type="submit"]'))
    .filter(visible)
    .slice(0, 8)
    .map((el) => {
      const text = clean(el.innerText || el.value);
      return {
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute("role") || "button",
        name: clean(el.getAttribute("aria-label")) || text,
        text: text.slice(0, 80),
        testid: el.getAttribute("data-testid") || "",
        id: el.id || "",
      };
    });
  const FIELD_SEL = 'input:not([type="button"]):not([type="submit"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]),textarea,select,[contenteditable="true"]';
  const hasFields = !!dlg.querySelector(FIELD_SEL);
  // The popup's text boxes, by the words a person sees on them. What is in them is never read here.
  const fields = [];
  let hasPassword = false;
  let otherFields = false;
  for (const el of Array.from(dlg.querySelectorAll(FIELD_SEL)).filter(visible)) {
    const tag = el.tagName.toLowerCase();
    const kind = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : tag;
    if (kind === "password") { hasPassword = true; continue; }
    const named = clean((el.labels && el.labels[0] && el.labels[0].textContent) || el.getAttribute("aria-label"));
    const label = named || clean(el.getAttribute("placeholder"));
    if (!["text", "email", "number", "tel", "url", "search", "textarea"].includes(kind) || !label || label.length > 120) {
      otherFields = true;
      continue;
    }
    fields.push({ label, kind, by: named ? "label" : "placeholder" });
  }
  // Facts about what kind of surface this is. They never decide anything on their own; they let a
  // failure say "a progress panel was on screen" instead of "a popup", and keep the picture honest.
  const modal = isModal(dlg);
  // Does it stop the person (or the run) from reaching the rest of the page? Measured, never read from words:
  // true = a modal, a covering backdrop, or an inert page; false = every point outside it reaches ordinary page
  // content; null = could not tell (a frame, an unreadable page). Callers treat null like true.
  // `why` names the branch that decided, so a verdict can say which fact it rested on.
  const measured = (() => {
    if (modal) return { v: true, why: "modal" };
    try {
      if (document.querySelector("[inert]") && !dlg.closest("[inert]")) return { v: true, why: "inert_page" };
      const vw = window.innerWidth, vh = window.innerHeight;
      const r = dlg.getBoundingClientRect();
      const pts = [[8, 8], [vw - 8, 8], [8, vh - 8], [vw - 8, vh - 8], [vw / 2, 8], [vw / 2, vh - 8], [8, vh / 2], [vw - 8, vh / 2]]
        .filter(([x, y]) => x < r.left - 4 || x > r.right + 4 || y < r.top - 4 || y > r.bottom + 4);
      if (!pts.length) return { v: true, why: "covers_window" };
      let unknown = false;
      for (const [x, y] of pts) {
        const el = document.elementFromPoint(x, y);
        if (!el) { unknown = true; continue; }
        if (el === document.documentElement || el === document.body || dlg.contains(el)) continue;
        if (el.tagName === "IFRAME" || el.tagName === "FRAME") { unknown = true; continue; }
        const er = el.getBoundingClientRect();
        const coversWindow = er.width * er.height >= 0.9 * vw * vh && window.getComputedStyle(el).position === "fixed";
        if (!coversWindow) continue;
        // A fixed window-sized element over a point outside the dialog is a backdrop only when it holds little besides
        // the dialog (and, if the dialog is not inside it, little at all). One that holds far more text than that is the
        // page's own app shell, whether or not the dialog happens to be mounted inside it.
        const room = el.contains(dlg) ? (dlg.innerText || "").length : 0;
        if ((el.innerText || "").length <= room + 40) return { v: true, why: "backdrop" };
      }
      return unknown ? { v: null, why: "unreadable" } : { v: false, why: "page_reachable" };
    } catch (_) { return { v: null, why: "unreadable" }; }
  })();
  const blocks = measured.v;
  const blocks_reason = measured.why;
  const live =!!dlg.closest('[aria-live]:not([aria-live="off"]),[role="status"],[role="alert"],[role="log"]');
  const progress = !!dlg.querySelector('[role="progressbar"],progress,[aria-busy="true"]');
  // `full`: all it says, web components included, and its boxes as they stand (never a password), read as coverProbe reads
  // them, to tell it from another popup (popup_memory.js).
  const said = (n) => [n.innerText, ...[n, ...n.querySelectorAll("*")].filter((x) => x.shadowRoot).flatMap((x) => [...x.shadowRoot.children].map(said))].join(" ");
  const deep = (root, sel) => {
    const found = Array.from(root.querySelectorAll(sel));
    for (const n of [root, ...root.querySelectorAll("*")]) if (n.shadowRoot) found.push(...deep(n.shadowRoot, sel));
    return found;
  };
  const boxes = () => deep(dlg, 'input:not([type="button"]):not([type="submit"]):not([type="hidden"]), textarea, select, [contenteditable="true"]').filter(visible)
    .map((b) => [b.tagName, b.type || "", clean((b.labels && b.labels[0] && b.labels[0].textContent) || b.getAttribute("aria-label") || b.getAttribute("placeholder")),
      b.type === "password" ? "" : /^(checkbox|radio)$/.test(b.type) ? b.checked : b.tagName === "SELECT" ? [...b.selectedOptions].map((o) => clean(o.textContent)) : clean(b.value)]);
  return { title: title.slice(0, 120), text: clean(dlg.innerText).slice(0, 300), ...(full ? { words: clean(said(dlg)), boxes: boxes() } : {}), controls, hasFields, fields, hasPassword, otherFields, modal, blocks, blocks_reason, live, progress };
}

// EXEC-30 — live overlay probe. domInventory() truncates at 50 entries IN DOM ORDER, so a modal
// appended late to <body> can be cut out entirely even though it is the only thing blocking the
// step. This answers "is something sitting on top of the page right now" directly, independent of
// inventory order, and also catches the case where an overlay HIDES the target rather than
// intercepting a click (which never throws INTERCEPTED at all).
// ponytail: three hit-test points (center, top-center, bottom-center), not a full z-order sweep —
// upgrade to a denser grid if a real overlay is ever missed by all three.
function overlayProbe() {
  const DIALOG_SEL = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .modal';
  const vw = window.innerWidth, vh = window.innerHeight;
  const points = [[vw / 2, vh / 2], [vw / 2, vh * 0.15], [vw / 2, vh * 0.85]];

  function isOverlayish(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    if (el.matches && el.matches(DIALOG_SEL)) return true;
    const cs = window.getComputedStyle(el);
    return cs.position === "fixed" || cs.position === "sticky";
  }

  function outermostOverlay(startEl) {
    let found = null;
    let el = startEl;
    while (el && el !== document.body && el !== document.documentElement) {
      if (isOverlayish(el)) found = el; // keep walking — want the OUTERMOST match
      el = el.parentElement;
    }
    return found;
  }

  let container = null;
  for (const [x, y] of points) {
    const hit = document.elementFromPoint(x, y);
    const candidate = outermostOverlay(hit);
    if (candidate) { container = candidate; break; }
  }
  if (!container) return null;

  const rect = container.getBoundingClientRect();
  const coverage = (Math.max(0, rect.width) * Math.max(0, rect.height)) / (vw * vh);
  if (coverage < 0.05) return null; // a slim sticky header is not "the story"

  // BUILD-26 stage (f): a duplicate of extractDescriptor's field shape, not a call to it —
  // page.evaluate() re-parses overlayProbe's source standalone in the page realm (see this
  // file's header comment), so it cannot close over or call the sibling extractDescriptor
  // function above. Same six fields resolver.js::scoreCandidate reads (role/name/text/testid/
  // anchorNeighbors/_hashPayload), without extractDescriptor's dynamic-class-token filtering —
  // unnecessary here since only role/name/text/testid ever become a selector, filtered again
  // server-side by selector_filters.py::selector_passes_filters before anything is proposed.
  function controlDescriptor(el) {
    const tag = el.tagName.toLowerCase();
    const ariaLabel = el.getAttribute("aria-label") || "";
    const text = (el.innerText || el.value || el.getAttribute("placeholder") || "").trim().slice(0, 80);
    const name = (ariaLabel || text || el.getAttribute("placeholder") || "").slice(0, 120);
    const testid = el.getAttribute("data-testid") || el.getAttribute("data-test") || el.getAttribute("data-test-id") || "";
    const role = el.getAttribute("role") || (tag === "button" ? "button" : tag === "a" && el.hasAttribute("href") ? "link" : "");
    if (!name && !text && !testid && !el.id) return null;
    const neighbors = [];
    const pushText = (n) => {
      const t = (n && n.textContent || "").trim();
      if (t && t.length < 60) neighbors.push(t);
    };
    pushText(el.parentElement);
    return {
      tag, role: role || undefined, name, text: text || undefined,
      testid: testid || undefined, id: el.id || undefined,
      anchorNeighbors: neighbors,
      _hashPayload: `${tag}|id=${el.id || ""}|${name}`,
    };
  }

  const controls = Array.from(container.querySelectorAll(
    'button, a[href], input, [role="button"], [role="link"]'
  )).slice(0, 15).map(controlDescriptor).filter(Boolean);

  // Container selector ladder (id > role > bounded css path) — the same priority order
  // recorder/bridge.js::buildDialogSignal uses for an observed dialog, duplicated rather than
  // shared for the same standalone-reparse reason as controlDescriptor above.
  function containerSignal(el) {
    if (el.id) return "#" + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id.replace(/[^a-zA-Z0-9_-]/g, c => "\\" + c));
    const role = el.getAttribute("role") || (el.getAttribute("aria-modal") === "true" ? "dialog" : "");
    if (role) return `[role="${role}"]`;
    const parts = [];
    let cur = el, depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      let part = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(n => n.tagName === cur.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
      depth++;
    }
    return parts.join(" > ") || null;
  }

  return {
    container: {
      tag: container.tagName.toLowerCase(),
      id: container.id || undefined,
      class: container.className && typeof container.className === "string" ? container.className.slice(0, 120) : undefined,
      role: container.getAttribute("role") || undefined,
      text: (container.innerText || "").trim().slice(0, 120),
      signal: containerSignal(container),
    },
    controls,
  };
}

// How many times `needle` appears in the page's visible text (case-insensitive). Used to see whether an uploaded
// file's name is on the page, and more times than before the upload. Closes over nothing (re-parsed in the page).
// Electron draws no window.prompt(): it raises no dialog event and the call does nothing (spike 2026-11-16, an
// Electron view under CDP: alert and confirm arrive as dialogs, prompt never does). So in a host-owned browser (Build
// Studio's test pane, Conxa Execute) the run answers a recorded prompt itself, the way the recorder's dialog server
// does: the next prompt() returns the recorded answer (null = Cancel), once, and puts the page's own prompt back.
function armPrompt(answer) {
  var own = window.prompt;
  window.prompt = function () {
    window.prompt = own;
    window.__conxaPromptAnswered = (window.__conxaPromptAnswered || 0) + 1;
    return answer;
  };
  return true;
}

// Electron's own OK/Cancel box stays on screen after a late answer and disables Studio's window (BUILD-117 (4).1, spike
// 2026-11-25). So in a host-owned browser the page's confirm() is replaced for the step: with no answer armed it
// returns Cancel at once and notes the box's words (takeBoxes), so the run can ask the person and run the step again
// with their answer armed (`answer` true/false, used once). Closes over nothing (re-parsed in the page).
function armBoxShim(answer) {
  var w = window;
  if (!w.__conxaOwnConfirm) {
    w.__conxaOwnConfirm = w.confirm;
    w.__conxaBoxes = [];
    w.confirm = function (message) {
      if (w.__conxaBoxAnswer === true || w.__conxaBoxAnswer === false) {
        var armed = w.__conxaBoxAnswer;
        w.__conxaBoxAnswer = undefined;
        return armed;
      }
      w.__conxaBoxes.push(String(message == null ? "" : message));
      return false;
    };
  }
  if (answer === true || answer === false) w.__conxaBoxAnswer = answer;
  return true;
}

// The words of every box the shim refused since the last look (and clears them).
function takeBoxes() {
  var seen = window.__conxaBoxes || [];
  window.__conxaBoxes = [];
  return seen;
}

// Puts the page's own confirm() back (a recorded box is answered by the browser's own dialog, never the shim).
function disarmBoxShim() {
  if (window.__conxaOwnConfirm) {
    window.confirm = window.__conxaOwnConfirm;
    window.__conxaOwnConfirm = null;
  }
  window.__conxaBoxAnswer = undefined;
  return true;
}

// Whether an armed prompt() was answered since the last look (and resets the count).
function takePromptAnswered() {
  var n = window.__conxaPromptAnswered || 0;
  window.__conxaPromptAnswered = 0;
  return n > 0;
}

// Hides (never presses) the layers that hold nothing but an advert network's own frame. An advert is known by where its
// frame comes from, never by its words; anything else in the layer (text, a button, another frame) and it is no advert.
// shortcut: only an open frame with an address is known; add a host when a site shows another network's cover.
function hideAds(hosts) {
  const isAd = (frame) => {
    try {
      const host = new URL(frame.src).hostname;
      return hosts.some((h) => host === h || host.endsWith(`.${h}`));
    } catch (_) { return false; }
  };
  // An advert's layer: the network's frame and the bare boxes round it, nothing else. A picture, a word, a web component,
  // anything that can be pressed, or one more box that shows, and it may be the site speaking.
  const bare = (n) => ["DIV", "SPAN", "INS", "CENTER"].includes(n.tagName) && !n.shadowRoot
    && !Array.from(n.attributes).some((a) => /^(on|aria-|role$|title$|tabindex$)/i.test(a.name))
    && window.getComputedStyle(n).backgroundImage === "none"
    && ["::before", "::after"].every((p) => ["none", "normal", '""'].includes(window.getComputedStyle(n, p).content))
    && Array.from(n.childNodes).every((t) => t.nodeType !== 3 || !t.nodeValue.trim());
  const inert = (n) => ["SCRIPT", "STYLE", "NOSCRIPT", "LINK"].includes(n.tagName);
  const onlyAds = (layer) => [layer, ...layer.querySelectorAll("*")].every((n) => inert(n)
    || (n.tagName === "IFRAME" ? isAd(n) : bare(n) && Array.from(n.querySelectorAll("iframe")).some(isAd)));
  let hidden = 0;
  for (const frame of Array.from(document.querySelectorAll("iframe")).filter(isAd)) {
    let layer = null;
    for (let n = frame; n && n !== document.body && n !== document.documentElement && onlyAds(n); n = n.parentElement) {
      if (window.getComputedStyle(n).position === "fixed") layer = n;
    }
    const box = layer && layer.getBoundingClientRect();
    if (!box || !box.width || !box.height) continue;
    layer.style.setProperty("display", "none", "important");
    hidden += 1;
  }
  return hidden;
}

/** What the popup round `el` says, or null. The recorder has the same function (recorder/bridge.js); change both together. */
function popupWords(el) {
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
  const up = (n) => n.parentElement || (n.getRootNode() || {}).host || null;
  const isDialog = (n) => /^(alert)?dialog$/i.test(n.getAttribute("role") || "") || n.getAttribute("aria-modal") === "true"
    || (n.tagName === "DIALOG" && n.hasAttribute("open"));
  let box = null;
  for (let n = el, depth = 0; n && depth < 10 && !box; n = up(n), depth++) if (isDialog(n)) box = n;
  for (let n = el; n && !box && n !== document.body && n !== document.documentElement; n = up(n)) {
    // A close button often floats by itself: its layer is the first one that says more than the button does.
    if (clean(n.textContent) === clean(el.textContent)) continue;
    const css = window.getComputedStyle(n);
    if (["fixed", "sticky"].includes(css.position) || (css.position === "absolute" && Number(css.zIndex) > 0) || /\b(cookie|consent|gdpr|onetrust|truste|banner)\b/i.test(`${n.id || ""} ${n.getAttribute("class") || ""}`)) box = n;
  }
  if (!box) return null;
  const by = box.getAttribute("aria-labelledby") && document.getElementById(box.getAttribute("aria-labelledby").split(/\s+/)[0]);
  const heading = box.querySelector("h1,h2,h3,h4,[role=heading]");
  const title = clean(by && by.textContent) || clean(box.getAttribute("aria-label")) || clean(heading && heading.textContent);
  return { title: title.slice(0, 120), message: clean(box.textContent).slice(0, 300) };
}

module.exports = { popupWords, armPrompt, armBoxShim, takeBoxes, disarmBoxShim, takePromptAnswered, overlayProbe, dialogProbe, hideAds };
