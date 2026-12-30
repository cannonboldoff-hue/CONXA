"use strict";
// In-page: stillness, whether a click reached its element, and what covers it.

// RAF-stable check: bounding box must be unchanged across two animation frames.
function rafStable(el) {
  return new Promise(resolve => {
    const r1 = el.getBoundingClientRect();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const r2 = el.getBoundingClientRect();
      resolve(Math.abs(r1.x - r2.x) < 1 && Math.abs(r1.y - r2.y) < 1
        && Math.abs(r1.width - r2.width) < 1 && Math.abs(r1.height - r2.height) < 1);
    }));
  });
}

function isDisabled(el) {
  return el.disabled === true || el.getAttribute("aria-disabled") === "true";
}

// "Did the click reach the element?" asked of the page itself, not of Playwright. A click can be dispatched and still
// land on something else (a banner in front, a transparent layer) or on nothing, and a step that clicked nothing
// must not be reported as done. armClickWitness listens, on the window and before the page's own handlers, for the
// next trusted click; readClickWitness reports where it went. The page's reply is always one of:
//   received  the click reached the element (or something inside / around it)
//   elsewhere the click went to another element, which is described
//   none      no click arrived anywhere
//   unknown   the page cannot say (the element is gone, the page was replaced): never a failure
function armClickWitness(el, withCover) {
  try { if (window.__conxaClick && window.__conxaClick.off) window.__conxaClick.off(); } catch (_) { /* stale */ }
  // The covering layer coveredByOwnControl just found counts as the element's own only when the caller says so.
  const w = { el, seen: [], group: withCover === true ? (window.__conxaOwnGroup || null) : null };
  window.__conxaOwnGroup = null;
  // The whole path, not ev.target: at the window the target of a click inside a web component is retargeted to the
  // component's host, which would make a button inside it look like "something else".
  const onClick = (ev) => { if (ev.isTrusted) w.seen.push(typeof ev.composedPath === "function" && ev.composedPath().length ? ev.composedPath() : [ev.target]); };
  window.addEventListener("click", onClick, true);
  w.off = () => window.removeEventListener("click", onClick, true);
  window.__conxaClick = w;
  return true;
}

// What a press on this list row could change that a person could see (MD-42): `own` is the row, the boxes and the address,
// `words` the page's text. Where the cursor is does not count: any press moves it. A row marked as
// chosen says only that. null = no verdict: its effect may show where this page cannot look.
function pickSignature(row) {
  if (window !== window.top || row.getRootNode() !== document) return null;
  const on = (n) => n.getAttribute("aria-selected") === "true" || n.getAttribute("aria-checked") === "true" || n.checked === true;
  if (on(row) || Array.from(row.querySelectorAll("*")).some(on)) return { own: "chosen" };
  const boxes = Array.from(document.querySelectorAll("input, select, textarea"));
  return {
    own: JSON.stringify([row.outerHTML, location.href, boxes.map((b) => (b.type === "password" ? "" : `${b.value}|${b.checked}`))]),
    words: document.body.innerText,
  };
}

function readClickWitness() {
  const w = window.__conxaClick;
  if (!w) return { state: "unknown" };
  window.__conxaClick = null;
  try { w.off(); } catch (_) { /* gone */ }
  const el = w.el;
  if (!el || !el.isConnected) return { state: "unknown" };
  if (!w.seen.length) return { state: "none" };
  const hit = w.seen.some((path) => path.some((n) => n === el) || path.some((n) => el.contains && n && n.nodeType === 1 && el.contains(n))
    || (w.group && path.some((n) => n === w.group)));
  if (hit) return { state: "received" };
  const t = w.seen[0][0];
  const words = ((t && (t.getAttribute && (t.getAttribute("aria-label") || t.getAttribute("id"))) || t && t.innerText || "") + "").trim().slice(0, 40);
  return { state: "elsewhere", where: ((t && t.tagName) || "element").toLowerCase() + (words ? ` "${words}"` : "") };
}

// A control drawn in layers (a dropdown whose grey "Please select" text sits under the box that takes the typing): the
// recorded click is on plain text, a layer of the same small control is in front of it, and a person's click there works.
// True (and the covering layer is remembered for the click witness) only when ALL hold: the element is itself plain (not a
// button, link, field or anything pressable) and not disabled; the covering layer and everything between it and the shared
// parent (two levels at most) is plain too (not pressable, not a dialog, popover, busy or fixed layer). A pressable thing
// covered by anything (a busy overlay, a sibling button, a tooltip wrapper) is never forced: Playwright's refusal stands.
function coveredByOwnControl(el) {
  window.__conxaOwnGroup = null;
  try {
    if (!el || !el.isConnected) return false;
    const pressable = (n) => {
      const tag = n.tagName.toLowerCase(), role = (n.getAttribute("role") || "").toLowerCase();
      return /^(a|button|input|select|textarea|summary|details|dialog|label|option)$/.test(tag)
        || (role && role !== "presentation" && role !== "none" && role !== "generic")
        || n.hasAttribute("tabindex") || n.hasAttribute("onclick") || n.hasAttribute("popover")
        || n.getAttribute("aria-busy") === "true" || n.getAttribute("aria-modal") === "true"
        || (n.isContentEditable === true);
    };
    if (pressable(el) || el.closest('[disabled], [aria-disabled="true"]')) return false;
    const inView = (r) => r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
    let r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    if (!inView(r)) { el.scrollIntoView({ block: "center", inline: "center" }); r = el.getBoundingClientRect(); }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || hit === el || el.contains(hit)) return false;
    let group = el;
    for (let i = 0; i < 2 && group && !group.contains(hit); i++) group = group.parentElement;
    if (!group || !group.contains(hit) || group === document.body || group === document.documentElement) return false;
    let depth = 0;
    for (let n = hit; n && n !== group; n = n.parentElement, depth++) {
      if (depth > 2 || pressable(n)) return false;
      const pos = window.getComputedStyle(n).position;
      if (pos === "fixed" || pos === "sticky") return false;
    }
    window.__conxaOwnGroup = hit;
    return true;
  } catch (_) { return false; }
}

// A radio or checkbox drawn by its own label (the input not rendered, transparent, or tucked behind the label): how to
// reach the label a person presses. `{ wrap: true }` when the label holds the input, `{ forId }` when it points at it by
// id, null when the input can take the click itself or something other than its own label covers it.
function coveringOwnLabel(el) {
  const type = String((el && el.type) || "").toLowerCase();
  if ((type !== "radio" && type !== "checkbox") || !el.labels || !el.labels.length) return null;
  const shown = (n) => { const b = n.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const labels = Array.from(el.labels).filter(shown);
  if (!labels.length) return null;
  let label = labels[0];
  if (shown(el)) {
    let r = el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.bottom > window.innerHeight || r.right > window.innerWidth) {
      el.scrollIntoView({ block: "center", inline: "center" });
      r = el.getBoundingClientRect();
    }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || hit === el) return null;
    label = labels.find((l) => l === hit || l.contains(hit));
    if (!label) return null;
  }
  if (label.contains(el)) return { wrap: true };
  return el.id && !el.id.includes('"') ? { forId: el.id } : null;
}

// Where to put the pointer to reveal a hidden element: the centres of its nearest visible ancestors, innermost first
// (at most three, kept inside the window). A menu item that only shows while its menu is hovered has a visible ancestor
// (the menu), and hovering it is what a person does. Empty when the element has no visible ancestor.
function revealHoverPoints(el) {
  const points = [];
  const vw = window.innerWidth, vh = window.innerHeight;
  let node = el.parentElement;
  while (node && points.length < 3) {
    const r = node.getBoundingClientRect();
    const cs = window.getComputedStyle(node);
    if (r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none") {
      const x = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
      const y = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
      if (!points.some((p) => Math.abs(p.x - x) < 2 && Math.abs(p.y - y) < 2)) points.push({ x, y });
    }
    node = node.parentElement;
  }
  return points;
}

// A spot where a resting pointer cannot open anything: a point that reaches the page itself (or inert text), outside any
// dialog and not on or inside anything a pointer could act on. Used to take the pointer off the page before the run stops
// on a popup (run/page_watch.js::parkAndRecheck). Returns {x, y}, or null when no such spot is found (then the pointer stays put).
// Re-parsed standalone in the page realm like every function here, so it closes over nothing.
function neutralPoint() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const ACTIVE = 'a,button,input,select,textarea,summary,label,[role],[tabindex],[onclick],[onmouseover],[onmouseenter],[data-tooltip],[title],[aria-haspopup]';
  const spots = [[2, 2], [vw - 3, 2], [2, vh - 3], [vw - 3, vh - 3], [vw / 2, 2], [vw / 2, vh - 3], [2, vh / 2], [vw - 3, vh / 2], [vw / 2, vh / 2]];
  for (const [x, y] of spots) {
    const el = document.elementFromPoint(x, y);
    if (!el) continue;
    if (el === document.documentElement || el === document.body) return { x: Math.round(x), y: Math.round(y) };
    if (el.tagName === "IFRAME" || el.tagName === "FRAME") continue;
    if (el.closest('[role="dialog"],[role="alertdialog"],dialog,[aria-modal="true"]') || el.closest(ACTIVE)) continue;
    return { x: Math.round(x), y: Math.round(y) };
  }
  return null;
}

// Where the page says the mouse arrived, as [x, y], or null. Resolves on the first mousemove.
function firstMouseMove() {
  return new Promise((resolve) => {
    const done = (v) => { removeEventListener("mousemove", on, true); resolve(v); };
    const on = (e) => done([e.clientX, e.clientY]);
    addEventListener("mousemove", on, true);
    setTimeout(() => done(null), 1500);
  });
}

// The popup that lies over `el` (what a step is after), or, without one, over the middle of the page: { title, text,
// buttons }, marked data-conxa-popup. null when nothing is there but the page, a bar at its top or an empty mask.
// Without `el` only a box the site calls a dialog counts: any other layer may be the page itself.
// `own`: the popup `el` (a recorded close button) sits in, instead of one over it.
function coverProbe(el, own) {
  const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const BUTTON = 'button, [role="button"], input[type="button"], input[type="submit"]'
    + (own ? ', a:not([href]), a[href^="#"], a[href^="javascript:"], a[class*="btn" i], a[class*="button" i]' : "");
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
  const out = (n) => n.parentElement || (n.getRootNode() || {}).host;
  const within = (n, layer) => { for (let p = n; p; p = out(p)) if (p === layer) return true; return false; };
  const shown = (n) => {
    const r = n.getBoundingClientRect(), cs = window.getComputedStyle(n);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
  };
  const deep = (root, sel) => {
    const found = Array.from(root.querySelectorAll(sel));
    for (const n of [root, ...root.querySelectorAll("*")]) if (n.shadowRoot) found.push(...deep(n.shadowRoot, sel));
    return found;
  };
  const over = (x, y, anyLayer) => {
    // Under Conxa's own bar: what it lies over is what is in the way.
    let hit = document.elementsFromPoint(x, y).find((n) => !n.closest("#__conxa_handover_banner__")) || null;
    while (hit && hit.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    if (!hit || (el && within(hit, el))) return null;
    let layer = null;
    for (let n = hit; n && n !== document.body && n !== document.documentElement; n = out(n)) {
      if (el && within(el, n)) break;
      if (n.matches(DIALOG)) layer = n;
      else if (anyLayer && ["fixed", "sticky", "absolute"].includes(window.getComputedStyle(n).position)) layer = n;
    }
    return layer;
  };
  for (const n of deep(document, "[data-conxa-popup]")) n.removeAttribute("data-conxa-popup");
  let layer = null;
  let mask = false;
  if (own) {
    // The dialog round it, else the nearest layer; a fixed one round that is the whole popup, unless it holds the page's own
    // menu or main part.
    for (let n = out(el); n && n !== document.body && n !== document.documentElement; n = out(n)) {
      const at = window.getComputedStyle(n).position;
      const holdsMore = clean(n.innerText) !== clean(el.innerText) || deep(n, "input, iframe").some(shown);
      const whole = at === "fixed" && holdsMore && !(layer && deep(n, 'main, nav, [role="main"], [role="navigation"]').length);
      if (whole || n.matches(DIALOG) || (!layer && holdsMore && ["fixed", "sticky", "absolute"].includes(at))) layer = n;
      if (n.matches(DIALOG)) break;
    }
    if (!layer) return null;
  }
  const r = el && el.getBoundingClientRect();
  if (!layer) layer = r ? over(r.left + r.width / 2, r.top + r.height / 2, true) : null;
  const covers = !own && !!layer; // something lies over the element itself
  mask = !!layer && !clean(layer.innerText) && !deep(layer, `${BUTTON}, input, iframe`).some(shown);
  if (!own && (!layer || mask)) {
    const middle = over(window.innerWidth / 2, window.innerHeight / 2, mask);
    layer = middle !== layer ? middle : null;
    layer = layer || (mask ? deep(document, DIALOG).filter((n) => shown(n) && !(el && within(el, n))).pop() : null);
  }
  if (!layer || layer.id === "__conxa_handover_banner__") return null;
  const box = layer.getBoundingClientRect();
  if (!own && !layer.matches(DIALOG) && box.top <= 0 && box.height > 0 && box.height < 120) return null;
  const buttons = deep(layer, BUTTON).filter((b) => shown(b) && !(own && b.closest('nav, [role="navigation"]'))).slice(0, 8).map((b) => clean(b.getAttribute("aria-label")) || clean(b.innerText || b.value));
  const text = clean(layer.innerText);
  if (!text && !buttons.length && !deep(layer, "input, iframe").some(shown)) return null;
  layer.setAttribute("data-conxa-popup", "");
  const inner = layer.matches(DIALOG) ? layer : deep(layer, DIALOG).find(shown) || layer;
  const by = inner.getAttribute("aria-labelledby") && inner.getRootNode().getElementById(inner.getAttribute("aria-labelledby").split(/\s+/)[0]);
  const heading = deep(layer, "h1,h2,h3,h4,[role=heading]").find(shown);
  const title = clean(by && by.textContent) || clean(inner.getAttribute("aria-label")) || clean(heading && heading.textContent);
  // All it says, web components included, and its boxes as they stand (never a password): to tell it from another popup.
  const said = (n) => [n.innerText, ...[n, ...n.querySelectorAll("*")].filter((x) => x.shadowRoot).flatMap((x) => [...x.shadowRoot.children].map(said))].join(" ");
  const boxes = own ? [] : deep(layer, 'input:not([type="button"]):not([type="submit"]):not([type="hidden"]), textarea, select, [contenteditable="true"]').filter(shown)
    .map((b) => [b.tagName, b.type || "", clean((b.labels && b.labels[0] && b.labels[0].textContent) || b.getAttribute("aria-label") || b.getAttribute("placeholder")),
      b.type === "password" ? "" : /^(checkbox|radio)$/.test(b.type) ? b.checked : b.tagName === "SELECT" ? [...b.selectedOptions].map((o) => clean(o.textContent)) : clean(b.value)]);
  return { title: (title || text).slice(0, 120), text: text.slice(0, 300), ...(own ? { words: text.slice(0, 20000) } : { words: clean(said(layer)), boxes }), buttons: buttons.filter(Boolean),
    dialog: inner.matches(DIALOG), modal: inner.matches('[aria-modal="true"], dialog:modal'), covers, fields: deep(layer, 'input:not([type="button"]):not([type="submit"]):not([type="hidden"]), textarea, select').some(shown) };
}

function holdsButtons(el) {
  return !!el.querySelector('button, [role="button"], input');
}

// Whether any words sit under a heading: in a visible element after it, or after the element that holds it. One level up
// only, so a footer far away never counts. A heading with nothing under it is the whole answer (BUG-31).
function hasContentUnder(el) {
  const shown = (n) => {
    const r = n.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && (n.innerText || "").trim().length > 0;
  };
  for (let node = el, hops = 0; node && hops < 2; node = node.parentElement, hops++) {
    for (let s = node.nextElementSibling; s; s = s.nextElementSibling) if (shown(s)) return true;
  }
  return false;
}

module.exports = {
  hasContentUnder,
  rafStable,
  isDisabled,
  revealHoverPoints,
  armClickWitness,
  readClickWitness,
  pickSignature,
  coveringOwnLabel,
  coveredByOwnControl,
  neutralPoint,
  firstMouseMove,
  holdsButtons,
  coverProbe,
};
