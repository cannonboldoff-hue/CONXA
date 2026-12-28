"use strict";

// Functions Playwright serializes via page.evaluate()/locator.evaluate() and runs inside the
// browser page realm (Function.prototype.toString(), re-parsed in-page — NOT in this Node
// process). Each export below must stay fully self-contained: no closures over module-scope
// vars, no calls into other app modules. That constraint is also why this file is obfuscated
// with --string-array/--self-defending OFF in the build scripts (build-runtime-app.yml,
// build-app-local.ps1) while the rest of the app layer keeps full obfuscation: those two
// transforms rewrite a function body to reference a module-scope decoder/guard var, which does
// not exist once the source is re-parsed in the browser — see the scroll ReferenceError this
// file was extracted to fix.

// ── Page-side fingerprint extractor ─────────────────────────────────────────
// Returns the comparable attributes for one candidate element plus the stable-hash payload
// string. The payload mirrors compiler/stable_hash.py so the Node-side SHA256 (resolve_adapter.js)
// matches the compiled stable_hash when the recorded attributes match.
function extractDescriptor(el) {
  const DYNAMIC_TOKENS = new Set([
    "focus", "hover", "active", "focus-visible", "focus-within",
    "loading", "animating", "transitioning", "selected", "disabled",
    "expanded", "collapsed", "open", "closed", "checked", "pressed",
    "dragging", "dragged", "dropping",
  ]);
  const DYNAMIC_PREFIXES = ["is-", "has-", "js-", "animate-", "transition-", "state-"];
  const SKIP = new Set([
    "class", "style", "tabindex",
    "aria-expanded", "aria-selected", "aria-checked", "aria-disabled",
    "aria-pressed", "aria-current", "aria-busy",
    "data-state", "data-active", "data-focus", "data-open",
  ]);

  // Words wrapped inside a link or button (<a><span>title</span></a>) are that link: the recorder names it, and a text
  // signal lands on the span inside. Only a plain wrapper with no role, id, test id, click handler or tab stop of its
  // own, saying exactly the same (EZ-97). `ownTag` and the wrapper's own hash keep a pack that did record the wrapper
  // (a capture) from reading as another kind of element, or losing to a look-alike outside any link.
  let wrapper = null;
  if (!["role", "id", "data-testid", "data-test-id", "data-test", "data-cy", "onclick", "tabindex"].some((a) => el.getAttribute(a)) && !/^(a|button|input|img|textarea|select|nav|main|h[1-6])$/i.test(el.tagName || "")) {
    const holder = el.parentElement && el.parentElement.closest && el.parentElement.closest("a[href],button");
    const words = (n) => String(n.innerText || n.textContent || "").replace(/\s+/g, " ").trim();
    if (holder && words(el) && words(holder) === words(el)) {
      wrapper = el;
      el = holder;
    }
  }

  const tag = (el.tagName || "").toLowerCase();
  const attrsObj = {};
  for (const a of Array.from(el.attributes || [])) {
    const k = a.name.toLowerCase();
    if (SKIP.has(k) || k.startsWith("data-conxa-")) continue;
    if (k === "class") {
      const stable = String(a.value || "").split(/\s+/).filter(c => {
        const lc = c.toLowerCase();
        if (!c || DYNAMIC_TOKENS.has(lc)) return false;
        return !DYNAMIC_PREFIXES.some(p => lc.startsWith(p));
      });
      if (stable.length) attrsObj["class"] = stable.sort().join(" ");
    } else {
      attrsObj[k] = String(a.value || "");
    }
  }
  const sortedAttrs = Object.keys(attrsObj).sort().map(k => `${k}=${attrsObj[k]}`).join("&");

  const ariaLabel = el.getAttribute("aria-label") || "";
  const nameAttr = el.getAttribute("name") || "";
  // The hash input is the recorder's, field for field (compiler/stable_hash.py over bridge.js's
  // target): tag, only `role` + stable `data-*` attributes (never id/name/type/href/class), and the
  // name as aria-label || name || visible text. Anything else here and a recorded hash can never match.
  const shown = (n) => (typeof n.innerText === "string" ? n.innerText : (n.textContent || "")).replace(/\s+/g, " ").trim();
  const hashInput = (node) => {
    const nodeTag = (node.tagName || "").toLowerCase();
    const hashAttrs = [];
    for (const a of Array.from(node.attributes || [])) {
      const k = a.name.toLowerCase();
      if (SKIP.has(k) || k.indexOf("data-conxa-") === 0 || k === "data-testid" || k === "data-test-id" || k === "data-test" || k === "data-cy") continue;
      if (k !== "role" && k.indexOf("data-") !== 0) continue;
      const v = String(a.value || "").trim();
      const longMixed = v.length >= 16 && !/\s/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v) && /^[A-Za-z0-9_\-]+$/.test(v);
      if (!v || v.length > 64 || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) || /^[0-9a-f]{16,}$/i.test(v) || longMixed) continue;
      hashAttrs.push([k, v]);
    }
    const PREF = ["role", "data-key", "data-command", "data-action", "data-value"];
    hashAttrs.sort((x, y) => {
      const rx = PREF.indexOf(x[0]) === -1 ? 99 : PREF.indexOf(x[0]);
      const ry = PREF.indexOf(y[0]) === -1 ? 99 : PREF.indexOf(y[0]);
      return rx !== ry ? rx - ry : (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0);
    });
    const hashAttrStr = hashAttrs.slice(0, 12).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
    // A button drawn as <input type=submit value="Transfer"> is named by its value (bridge.js value_label).
    const type = (node.getAttribute("type") || "").toLowerCase();
    const valueLabel = nodeTag === "input" && (type === "submit" || type === "button" || type === "reset")
      ? (node.getAttribute("value") || "") : "";
    const axName = (node.getAttribute("aria-label") || node.getAttribute("name") || valueLabel || shown(node).slice(0, 80)).trim();
    return { payload: `${nodeTag}|${hashAttrStr}|${axName}`, valueLabel };
  };
  const shownText = shown(el);
  const typeAttr = (el.getAttribute("type") || "").toLowerCase();
  const { payload: hashPayload, valueLabel } = hashInput(el);
  // A form field also hashes its own id (unless handed out per render), form-field name, placeholder and input type,
  // so two plain boxes differ (compiler/stable_hash.py::form_field_part, same rule). A pack built before carries the
  // hash without it, so that one is kept too (_legacyHashPayload) and resolver.js accepts either.
  let fieldPart = "";
  if (tag === "input" || tag === "textarea" || tag === "select") {
    const rawId = (el.getAttribute("id") || "").trim();
    // compiler/selector_filters.py::is_dynamic_id
    const dynamicId = !rawId || rawId.startsWith("_r_") || rawId.replace(/^\\+/, "").startsWith(":")
      || /^(?:ember|react|vue|ng|mat|cdk)[-_]?\d+/i.test(rawId) || /[:][a-z0-9]{6,}/i.test(rawId)
      || /-[a-f0-9]{8,}\b/i.test(rawId) || (/\d/.test(rawId) && /[_\-]/.test(rawId));
    fieldPart = [
      ["id", dynamicId ? "" : rawId],
      ["name", nameAttr.trim()],
      ["placeholder", (el.getAttribute("placeholder") || "").trim()],
      ["type", tag === "input" ? (typeAttr.trim() || "text") : ""],
    ].filter(p => p[1]).map(([k, v]) => `${k}=${v}`).join("&");
  }

  // Implicit-role best effort. This must cover every tag the compiler can record a role for,
  // not just the interactive ones: resolver.js's roleAgrees() returns false whenever EITHER
  // side is empty, so a tag missing here scores 0 against a fingerprint that names its role —
  // which silently vetoes an otherwise correctly-matched candidate. A bare <img> hit exactly
  // that: the compiled fingerprint said role "img", this said "", and the one structural
  // signal that DID find the element was rejected below the confidence threshold.
  let role = el.getAttribute("role") || "";
  if (!role) {
    if (tag === "a" && el.hasAttribute("href")) role = "link";
    else if (tag === "button") role = "button";
    else if (tag === "input") {
      const t = (el.getAttribute("type") || "text").toLowerCase();
      // Same map as the recorder (bridge.js::implicitAriaRole): a file box recorded as "button" read here as "textbox"
      // scored 0.2 and its one exact match was refused.
      role = ({ checkbox: "checkbox", radio: "radio", range: "slider", button: "button", submit: "button", reset: "button",
        file: "button", search: "searchbox", number: "spinbutton" })[t] || "textbox";
    }
    else if (tag === "img") role = "img";
    else if (tag === "textarea") role = "textbox";
    else if (tag === "select") role = el.hasAttribute("multiple") ? "listbox" : "combobox";
    else if (/^h[1-6]$/.test(tag)) role = "heading";
    else if (tag === "nav") role = "navigation";
    else if (tag === "main") role = "main";
  }

  const neighbors = [];
  const pushText = (n) => {
    const t = (n && n.textContent || "").trim();
    if (t && t.length < 60) neighbors.push(t);
  };
  pushText(el.parentElement);
  pushText(el.previousElementSibling);
  pushText(el.nextElementSibling);

  // `name` feeds resolver.js's fpName match — placeholder is included so a live candidate
  // for a label-less input (e.g. a search box) can still match a fingerprint the compiler
  // named from its placeholder (identity_bundle.py's aria_label||name||inner_text||placeholder).
  // `_hashPayload`/axName above deliberately excludes it — that mirrors stable_hash.py's
  // narrower ax_name (aria_label||name||inner_text) and must not drift from it.
  // alt/title mirror identity_bundle.py's _accessible_name — an <img>'s only real name is
  // its alt, so without them a live image candidate could never match a fingerprint named
  // from one.
  // The title of the section the element sits in: the last heading before it, its outermost shadow host standing in
  // for it. The same rule as the recorder (bridge.js sectionHeading); tells identical twins in different sections apart.
  let headingOf = el;
  for (let hops = 0; headingOf && hops < 10; hops++) {
    const rootNode = typeof headingOf.getRootNode === "function" ? headingOf.getRootNode() : null;
    if (!rootNode || !rootNode.host) break;
    headingOf = rootNode.host;
  }
  let sectionHeading = "";
  if (headingOf && typeof headingOf.compareDocumentPosition === "function" && typeof document.querySelectorAll === "function") {
    const heads = document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]");
    for (let i = 0; i < heads.length && i < 1000; i++) {
      const h = heads[i];
      if (h === headingOf || h.contains(headingOf)) continue;
      if (h.compareDocumentPosition(headingOf) & Node.DOCUMENT_POSITION_FOLLOWING) sectionHeading = h.textContent || "";
      else break;
    }
  }
  sectionHeading = String(sectionHeading).replace(/\s+/g, " ").trim().slice(0, 80);

  const placeholder = el.getAttribute("placeholder") || "";
  const altAttr = el.getAttribute("alt") || "";
  const titleAttr = el.getAttribute("title") || "";
  // The caption tied to a form control, by the recorder's first two rules (label[for] / enclosing label,
  // then aria-labelledby). Empty for anything else.
  let labelText = "";
  try {
    // Read as the recorder reads it: the words that show (innerText), of one label only, label[for] before a wrapping one.
    const words = (n) => String((n && n.innerText) || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const root = el.getRootNode && el.getRootNode();
    if (el.labels && el.labels.length) {
      labelText = words((el.id && root.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.labels[0]);
    } else {
      const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
      labelText = ids.map(i => words((root && root.getElementById ? root : document).getElementById(i)))
        .filter(Boolean).join(" ").slice(0, 80);
    }
  } catch (_) {}
  // A tied caption names a form control before its title or placeholder, as the browser does. The old order is kept too
  // (unlabelledName): a pack built before names such a box by its placeholder, and resolver.js compares that one for it.
  const unlabelledName = (ariaLabel || altAttr || titleAttr || placeholder || valueLabel || shownText || labelText || nameAttr).slice(0, 120);
  const isControl = ["input", "select", "textarea"].includes(tag)
    || ["textbox", "searchbox", "combobox", "listbox", "spinbutton", "checkbox", "radio"].includes(role);
  // The caption beside a control when none is tied to it, by the recorder's own rules (bridge.js::captureAssociatedLabel,
  // 2 and 4 to 6, comments there). Change one side and test_element_descriptor_agreement.py fails.
  const nearCaption = () => {
    const words = (n) => String((n && n.innerText) || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const around = el.closest("label");
    if (around) return words(around);
    if (tag === "input" ? /^(submit|reset|button|image|file)$/.test(typeAttr)
      : tag !== "select" && tag !== "textarea" && !el.isContentEditable && !/^(textbox|searchbox|combobox|listbox|spinbutton|slider|checkbox|radio|switch)$/.test(role)) return "";
    const parent = el.parentElement;
    for (const box of [parent, parent && parent.parentElement]) {
      const lab = box && Array.from(box.querySelectorAll("label")).find((l) => !l.contains(el));
      if (lab) return words(lab);
    }
    const tick = tag === "input" && /^(checkbox|radio)$/.test(typeAttr);
    const holds = (tag === "input" && !tick) || tag === "textarea" ? String(el.value || "").replace(/\s+/g, " ").trim() : "";
    let prev = /^(checkbox|radio)$/.test(typeAttr) ? null : el.previousSibling;
    while (prev && prev.nodeType === 3 && !prev.textContent.trim()) prev = prev.previousSibling;
    if (prev && prev.nodeType === 3) {
      const txt = prev.textContent.replace(/\s+/g, " ").trim();
      if (holds && txt === holds) return "";
      if (txt.length >= 2 && txt.length <= 60) return txt;
    }
    const heading = 'h1,h2,h3,h4,h5,h6,[role="heading"],header,nav,footer';
    for (const step of [-1, 1]) {
      let node = el;
      for (let depth = 0; depth < (step < 0 ? 8 : 1); depth++) {
        const container = node.parentElement;
        if (!container) break;
        const kids = Array.from(container.children);
        for (let i = kids.indexOf(node) + step; i >= 0 && i < kids.length; i += step) {
          const sib = kids[i];
          if (/^(input|button|select|textarea|a|option)$/i.test(sib.tagName) || !sib.getClientRects().length) continue;
          if (sib.querySelector('input,select,textarea,[contenteditable],[role="combobox"],[role="listbox"]')) continue;
          if (sib.matches(heading) || sib.querySelector(heading)) continue;
          const txt = words(sib);
          if (/^[A-Za-z]{3,9}\.?\s+\d{4}$|^\d{4}\s+[A-Za-z]{3,9}$/.test(txt)) continue;
          if (holds && txt === holds) return "";
          if (txt.length >= 2 && txt.length <= 60) return txt;
        }
        if (container.tagName === "FORM") break;
        node = container;
      }
    }
    const said = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean)
      .map((i) => words(document.getElementById(i))).filter(Boolean).join(" ").slice(0, 80);
    return said.length >= 2 && said.length <= 60 ? said : "";
  };
  let caption = labelText;
  try { if (!caption && !(el.labels && el.labels.length)) caption = nearCaption(); } catch (_) {}
  return {
    role,
    unlabelledName,
    caption, // the tied label, else the words beside the box: only tells which box not to offer (resolver.js::notTheDateBox), never which to use
    placeholder,
    // Same order as the recorder's accessible name (identity_bundle.py::_accessible_name); the form-field
    // `name` attribute comes last, only for an element with nothing else to be called, and is also compared
    // as its own field (nameAttr).
    name: (ariaLabel || (isControl && labelText) || unlabelledName).slice(0, 120),
    nameAttr,
    elId: el.getAttribute("id") || "",
    inputType: tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : "",
    label: labelText,
    text: shownText.slice(0, 120),
    testid: el.getAttribute("data-testid") || el.getAttribute("data-test-id") || "",
    anchorNeighbors: neighbors,
    sectionHeading,
    tag,
    ...(wrapper ? { ownTag: String(wrapper.tagName || "").toLowerCase() } : {}),
    // A person's click can never land on an element the page made unclickable (a placeholder drawn over a text box).
    noPointer: (() => { try { return getComputedStyle(el).pointerEvents === "none"; } catch (_) { return false; } })(),
    _hashPayload: fieldPart ? `${hashPayload}|field|${fieldPart}` : hashPayload,
    // A second hash a pack may hold: a form field's older one, or the wrapper's own (never both: no field is climbed).
    _legacyHashPayload: fieldPart ? hashPayload : wrapper ? hashInput(wrapper).payload : "",
  };
}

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

function scrollBy([x, y]) {
  window.scrollBy(x, y);
}

// BUILD-30: advance a virtualized container's scroll position by roughly one screenful, or
// reset to the top once the bottom is reached (so a recorded row above the current position is
// still reachable on a later pass). Called via Locator.evaluate(), so `el` is the container
// element Playwright already resolved — self-contained, no closure over module scope (see the
// file-header note: these functions are re-serialized and run standalone in the page realm).
function scrollVirtualContainerStep(el) {
  if (!el) return { advanced: false };
  const before = el.scrollTop;
  const step = Math.max(el.clientHeight || 300, 100);
  const atBottom = before + el.clientHeight >= el.scrollHeight - 2;
  el.scrollTop = atBottom ? 0 : before + step;
  return { advanced: el.scrollTop !== before };
}

// BUILD-30: no compiled virtualized_container hint and no entity binding to key a selector
// off — find the page's (or frame's) own dominant scrollable element (largest
// scrollHeight - clientHeight among auto/scroll-overflow elements) and scroll it the same way.
// For a virtualized listbox or long dropdown with nothing else to go on. Runs via Page/Frame
// .evaluate() (no element argument), so it reads `document` directly.
function scrollDominantScrollableElement() {
  let best = null;
  let bestRange = 0;
  const all = document.querySelectorAll("*");
  for (const el of all) {
    const range = el.scrollHeight - el.clientHeight;
    if (range <= 40 || range <= bestRange) continue;
    const style = getComputedStyle(el);
    if (style.overflowY !== "auto" && style.overflowY !== "scroll") continue;
    best = el;
    bestRange = range;
  }
  if (!best) return { advanced: false };
  const before = best.scrollTop;
  const step = Math.max(best.clientHeight || 300, 100);
  const atBottom = before + best.clientHeight >= best.scrollHeight - 2;
  best.scrollTop = atBottom ? 0 : before + step;
  return { advanced: best.scrollTop !== before };
}

function getScrollY() {
  return window.scrollY;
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

// What a field currently holds, as a person would read it. A text box, text area or list holds a `value`; a
// rich-text box (Gmail's message body, any editor built on contenteditable) holds text and has no value at all, so
// asking it for one fails even when the text really is there. A list answers with what it shows (the chosen
// option's label, "Name (Z to A)") and its value ("za") together: a step may have recorded either, and callers
// match by "contains". Anything else is not a field: null.
function readFieldValue(el) {
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "SELECT") {
    return Array.from(el.selectedOptions || []).map((o) => o.label + "\n" + o.value).join("\n");
  }
  if (tag === "INPUT" || tag === "TEXTAREA") return el.value;
  if (el.isContentEditable) return el.innerText;
  return null;
}

// The rows of the table or list `el` is (or holds), for an extract step that reads a whole table:
// { header, rows, total }. A row is the array of its cells' visible text. A table gives one row per <tr> (a row of
// only <th> is the header); a list gives one row per <li>, or per most-common-kind child, and its cells are the text of
// the item's innermost elements. Only what is shown is read (innerText leaves hidden text out). Runs in the page.
function readRows(start, limit) {
  // `limit` is a row count, or { max, after: true } for a read that was pointed at a heading: the table or list is then
  // the nearest one after it (its next siblings, then its parent's, up to four levels).
  const maxRows = typeof limit === "object" && limit ? limit.max : limit;
  const after = typeof limit === "object" && limit && limit.after === true;
  const listIn = (n) => (n.tagName === "TABLE" || n.tagName === "UL" || n.tagName === "OL" ? n
    : n.querySelector ? n.querySelector("table") || n.querySelector("ul") || n.querySelector("ol") : null);
  const container = typeof limit === "object" && limit && limit.container === true;
  const marked = typeof limit === "object" && limit && Array.isArray(limit.buttons) ? limit.buttons : [];   // link-button classes the person marked (EZ-53)
  // The "kind" of a row: its tag and class, minus the odd/even class a page uses to stripe alternate rows, so a list whose
  // rows alternate two classes is one list, not two halves of which one is dropped (EZ-51: 7 of 14 forecast periods).
  const sig = (c) => c.tagName + "." + String(typeof c.className === "string" ? c.className : "").split(/\s+/)
    .filter((t) => t && !/(^|[-_])(odd|even|alt|alternate|zebra|stripe|striped)([-_]|$)/i.test(t)).join(" ");
  let el = start;
  if (container) {
    // A read pointed at one item of a repeated list (one search result): the list is the nearest ancestor whose parent
    // holds three or more look-alike items of that kind. shortcut: fewer than three results reads nothing; widen when seen.
    // None found: the start is not an item of a list, and its own children (a results page's list plus its filter panel)
    // are not rows. Read nothing, so the run fails plainly instead of returning "2 rows" of junk (EZ-49).
    el = null;
    for (let n = start; n && n.parentElement; n = n.parentElement) {
      if (Array.from(n.parentElement.children).filter((c) => sig(c) === sig(n)).length >= 3) { el = n.parentElement; break; }
    }
    if (!el) return { header: [], rows: [], total: 0 };
  }
  if (after) {
    search: for (let n = start, depth = 0; n && depth < 4; n = n.parentElement, depth++) {
      for (let sib = n.nextElementSibling; sib; sib = sib.nextElementSibling) {
        const hit = listIn(sib);
        if (hit) { el = hit; break search; }
      }
    }
  }
  const clean = (n) => String(n.innerText != null ? n.innerText : n.textContent || "").replace(/\s+/g, " ").trim();
  let header = [];
  let rows = [];
  const table = el.tagName === "TABLE" ? el : el.querySelector("table");
  if (table) {
    for (const tr of Array.from(table.querySelectorAll("tr"))) {
      const cells = Array.from(tr.children).filter((c) => c.tagName === "TD" || c.tagName === "TH");
      if (!cells.length) continue;
      const texts = cells.map(clean);
      if (!header.length && !rows.length && cells.every((c) => c.tagName === "TH")) header = texts;
      else rows.push(texts);
    }
  } else {
    let items = Array.from(el.children);
    const li = items.filter((c) => c.tagName === "LI");
    if (li.length >= 2) items = li;
    else {
      const counts = {};
      for (const c of items) counts[sig(c)] = (counts[sig(c)] || 0) + 1;
      const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
      items = items.filter((c) => sig(c) === best);
    }
    // One cell is one value as a person reads it: a link or title is one value even when the site highlights part of
    // the name inside it (GitHub search: <a><em>markdown</em>-it/...</a>, BUG-49). Buttons and menus are not values.
    const skip = (n) => /^(BUTTON|SVG|SUMMARY|SCRIPT|STYLE|TEMPLATE)$/i.test(n.tagName)
      || !!(n.getAttribute && (/^(button|menu)$/.test(n.getAttribute("role") || "") || n.getAttribute("aria-hidden") === "true"))
      // a link drawn as a button (T-UX-42), unless the person pressed that kind of button while picking the list (EZ-53)
      || (n.tagName === "A" && /(^|[\s_-])(btn|button)([\s_-]|$)/i.test(String(n.className || ""))
        && !String(n.className || "").split(/\s+/).some((t) => marked.includes(t)));
    const whole = (n) => {
      const kids = Array.from(n.children);
      if (!kids.length) return true;
      if (/^(A|H[1-6])$/.test(n.tagName) && !n.querySelector("div,p,ul,ol,li,table")) return true;
      const own = Array.from(n.childNodes || []).filter((c) => c.nodeType === 3).map((c) => c.textContent.trim()).join("");
      return /[\p{L}\p{N}]/u.test(own) || (!!own && kids.every((c) => /^(EM|STRONG|B|I|MARK|WBR)$/.test(c.tagName)));
    };
    for (const item of items) {
      const found = [];
      const walk = (n) => {
        for (const c of Array.from(n.children)) {
          if (skip(c)) continue;
          if (whole(c)) found.push(clean(c));
          else walk(c);
        }
      };
      walk(item);
      const parts = found.filter((t, i, all) => t && all.indexOf(t) === i);
      rows.push(parts.length ? parts : [clean(item)]);
    }
  }
  rows = rows.filter((r) => r.some(Boolean));
  return { header, rows: rows.slice(0, maxRows), total: rows.length };
}

// The text of one row's cell under a named column header ("Email"), for a read that is "this column of the row that
// shows the typed name" (BUG-20). null when the row is not in a table or no header carries the name. Runs in the page.
function cellByColumn(row, column) {
  const norm = (t) => String(t == null ? "" : t).replace(/\s+/g, " ").trim().toLowerCase();
  const text = (n) => (n.innerText != null ? n.innerText : n.textContent);
  const table = row.closest ? row.closest("table") : null;
  const head = table && (table.querySelector("thead tr") || table.querySelector("tr"));
  if (!head) return null;
  const at = Array.from(head.children).findIndex((c) => norm(text(c)) === norm(column));
  const cell = at >= 0 ? row.children[at] : null;
  return cell ? String(text(cell)).replace(/\s+/g, " ").trim() : null;
}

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

// Page fingerprint used by server.js for change detection.
function pageFingerprint() {
  return {
    interactiveCount: document.querySelectorAll(
      'button, a[href], input, select, textarea, [role="button"], [role="link"]'
    ).length,
    text: (document.body && document.body.innerText || "").slice(0, 5000),
  };
}

// Selector shared by domInventory() (top-level document) and inventoryEntryForElement() (a
// single element already matched inside a frame — see run.js's frame-scoped inventory helper).
// Duplicated as a literal string in both call sites below rather than a shared const: these
// functions are serialized via Function.prototype.toString() and re-parsed standalone in the
// browser page realm (see file header) — they cannot close over module-scope values.
const INVENTORY_SELECTOR =
  'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="menuitem"], [role="option"]';

// Interactive-element inventory — shared by run.js's early-failure snapshot and server.js's
// post-cascade "current inventory" for Tier 3+ recovery context. Top-level document only; for a
// step whose target lives inside an iframe, run.js additionally gathers a frame-scoped inventory
// via inventoryEntryForElement() below (document.querySelectorAll cannot see into iframes).
function domInventory() {
  const seen = new Set();
  return Array.from(document.querySelectorAll(
    'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="menuitem"], [role="option"]'
  )).map(el => {
    const text = (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 80);
    const tag  = el.tagName.toLowerCase();
    const type = el.getAttribute("type")        || "";
    const role = el.getAttribute("role")        || "";
    const id   = el.id                          || undefined;
    const dt   = el.getAttribute("data-testid") || el.getAttribute("data-test") || undefined;
    const key  = `${tag}|${type}|${text}`;
    if (!text && !type && !id && !dt) return null;
    if (seen.has(key)) return null;
    seen.add(key);
    return { tag, type: type || undefined, role: role || undefined, text: text || undefined, id, "data-testid": dt };
  }).filter(Boolean).slice(0, 50);
}

// Per-element counterpart of domInventory(), for elements already matched inside a specific
// frame (run.js resolves the frame via rootCandidates()/frameLocator, then calls this via
// locator.evaluate() on each matched element — the same per-item pattern resolve_adapter.js
// already uses for candidate gathering). Field logic must stay identical to domInventory()'s
// per-element body above; returns null (skip) for elements with no identifying signal, same as
// domInventory() — dedup across elements is the caller's job since this only sees one at a time.
function inventoryEntryForElement(el) {
  const text = (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 80);
  const tag  = el.tagName.toLowerCase();
  const type = el.getAttribute("type")        || "";
  const role = el.getAttribute("role")        || "";
  const id   = el.id                          || undefined;
  const dt   = el.getAttribute("data-testid") || el.getAttribute("data-test") || undefined;
  if (!text && !type && !id && !dt) return null;
  return { tag, type: type || undefined, role: role || undefined, text: text || undefined, id, "data-testid": dt };
}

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

// A spot where a resting pointer cannot open anything: a point that reaches the page itself (or inert text), outside any
// dialog and not on or inside anything a pointer could act on. Used to take the pointer off the page before the run stops
// on a popup (run.js::parkAndRecheck). Returns {x, y}, or null when no such spot is found (then the pointer stays put).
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

// ── Login-completion signals (login_signals.js's page-side counterparts) ────────────────────────
// Self-contained for the same "in-page" reason as settleSignature/environmentSignature above: no
// closure over module scope, evaluated standalone once re-parsed in the page realm.

// Password-box lookout: does any frame currently show a password field? Same-origin iframes only
// — a cross-origin iframe throws on .contentDocument access by construction and is skipped, the
// same limitation every other page_scripts.js DOM probe already accepts for embedded content.
function passwordBoxProbe() {
  function hasPasswordField(root) {
    try { return !!root.querySelector('input[type="password"]'); } catch (_) { return false; }
  }
  if (hasPasswordField(document)) return true;
  var frames = document.querySelectorAll("iframe");
  for (var i = 0; i < frames.length; i++) {
    try {
      if (frames[i].contentDocument && hasPasswordField(frames[i].contentDocument)) return true;
    } catch (_) {}
  }
  return false;
}

// What the login wait (browser.js) sees on one page: "sign_in" = a way to sign in is on screen; "app" = something to
// click and no such thing; "text" = words only; "empty" = not drawn yet. A page that builds itself with JavaScript
// has no password box at first, so "no box" alone never means signed in.
// A button's words alone ("Sign in with Google" to link an account) do not count on a page that also offers to sign out.
// shortcut: the sign-out must be on screen (one hidden in a closed menu is not seen: a signed-out page may hold a hidden
// one too); "I'm signed in" still ends such a wait.
// shortcut: button words are English only (password boxes and autocomplete hints are not); add words when a site needs it.
function signInViewProbe() {
  var LABEL = /^((log|sign)[ -]?(in|on)( (with|to|using) .{1,40})?|continue with (google|microsoft|apple|sso|email)|email me a ((sign[ -]?in|login) )?(link|code))$/i;
  var HINT = /(^|\s)(username|current-password|one-time-code|webauthn)(\s|$)/i;
  var NAME = /^(username|j_username|loginfmt|identifierid)$/i;
  var OUT = /^(log|sign)[ -]?(out|off)$/i;
  var clickable = false, signIn = false, signInButton = false, signOut = false;
  function walk(root) {
    var all = root.querySelectorAll("*");
    for (var i = 0; i < all.length && !signIn; i++) {
      var el = all[i];
      if (el.shadowRoot) walk(el.shadowRoot);
      var tag = el.tagName;
      var input = tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
      var button = tag === "BUTTON" || tag === "A" || el.getAttribute("role") === "button" || (tag === "INPUT" && /^(submit|button)$/i.test(el.type));
      if (!(input || button || tag === "IFRAME") || el.type === "hidden" || !el.getClientRects().length) continue;
      if (el.ownerDocument.defaultView.getComputedStyle(el).visibility === "hidden") continue;
      if (tag === "IFRAME") { try { if (el.contentDocument) walk(el.contentDocument); } catch (_) {} continue; }
      clickable = true;
      if (tag === "INPUT" && (el.type === "password" || HINT.test(el.getAttribute("autocomplete") || "") || NAME.test(el.name || el.id || ""))) signIn = true;
      if (!button) continue;
      var words = String(el.innerText || el.value || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      if (LABEL.test(words)) signInButton = true;
      if (OUT.test(words)) signOut = true;
    }
  }
  walk(document);
  if (signIn || (signInButton && !signOut)) return "sign_in";
  if (document.readyState !== "complete") return "empty";
  if (clickable) return "app";
  return document.body && (document.body.innerText || "").trim() ? "text" : "empty";
}

// Pause-sign lookout: the one rule for "this page is a code-entry sign-in step", shared with Build
// Studio — auth_learning.PROBE_SCRIPT embeds this function verbatim, and
// conxa-cloud/tests/test_sign_in_step_agreement.py runs both sides on
// runtime/test/fixtures/sign_in_step_cases.json. Structure only, never words, so every language
// reads the same: a shown autocomplete="one-time-code" field, or two or more shown one-character
// boxes. "Approve on your phone" / "choose an account" screens have no such shape; they are left to
// the judge/backup-agreement ladder (login_signals.js::looksPaused).
function pauseSignProbe() {
  function shown(el) { return el.getClientRects().length > 0; }
  var hasOneTimeCodeAutocomplete = Array.prototype.some.call(document.querySelectorAll('input[autocomplete="one-time-code"]'), shown);
  var otpLikeInputCount = Array.prototype.filter.call(document.querySelectorAll('input[maxlength="1"]'), function (el) {
    var type = (el.getAttribute("type") || "text").toLowerCase();
    return (type === "text" || type === "tel" || type === "number") && shown(el);
  }).length;
  return {
    otpLikeInputCount: otpLikeInputCount,
    hasOneTimeCodeAutocomplete: hasOneTimeCodeAutocomplete,
    signInStep: hasOneTimeCodeAutocomplete || otpLikeInputCount >= 2,
  };
}

// Tickets lookout, storage half — cookie names come from Playwright's own context.cookies() in
// Node; this supplies the other half (localStorage/sessionStorage key COUNTS only, never values or
// even key names, per the "secrets stay on the machine" rule).
function storageKeyCounts() {
  function countKeys(storage) {
    try { return storage.length; } catch (_) { return 0; }
  }
  return { localStorageKeys: countKeys(window.localStorage), sessionStorageKeys: countKeys(window.sessionStorage) };
}

// One page's own origin + localStorage, in Playwright storageState's `origins[]` entry shape —
// browser.js::_captureState reads a host-owned (Conxa Execute) context page by page with this.
function originStorage() {
  const localStorage = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const name = window.localStorage.key(i);
      localStorage.push({ name, value: window.localStorage.getItem(name) });
    }
  } catch (_) {}
  return { origin: location.origin, localStorage };
}

// AUTH-8 — "Signed in as ___". Unlike every probe above, this one is DELIBERATELY text-reading:
// the whole point is to surface the actual account name as a positive confirmation, best-effort
// and never blocking (see browser.js's call site — a miss is silent, never a warning). Looks for
// a short (2-60 char) label on or near a marker that plausibly identifies an account/profile
// control, never a value with no such marker nearby (avoids grabbing arbitrary page headings).
function accountNameProbe() {
  var MARKER_SEL =
    '[aria-label*="account" i], [aria-label*="profile" i], [aria-label*="user menu" i], ' +
    '[data-testid*="account" i], [data-testid*="profile" i], [data-testid*="avatar" i], ' +
    'header [role="button"], nav [role="button"], [role="banner"] [role="button"]';
  function shortLabel(s) {
    var t = (s || "").trim().replace(/\s+/g, " ");
    return t.length >= 2 && t.length <= 60 ? t : "";
  }
  var candidates = document.querySelectorAll(MARKER_SEL);
  for (var i = 0; i < candidates.length; i++) {
    var el = candidates[i];
    var direct = shortLabel(el.getAttribute("aria-label")) || shortLabel(el.textContent);
    if (direct) return direct;
    var img = el.querySelector && el.querySelector("img[alt]");
    if (img) {
      var alt = shortLabel(img.getAttribute("alt"));
      if (alt) return alt;
    }
  }
  return "";
}

// Learned auth definitions (P0: Application Authentication Recording) — the interactive-marker
// half of an auth_learning observation (see conxa_compile/sign_in/auth_learning.py's PROBE_SCRIPT and
// its module docstring). Role+name pairs only, capped and deduped, same shape both Studio (at
// learn time) and the runtime (at evaluate time) gather — kept in sync by hand, not by sharing
// code across languages, since this one has to be re-parsed standalone in the page realm.
function authDefinitionMarkersProbe() {
  var markers = [];
  var seen = {};
  var els = document.querySelectorAll('button, a, [role="button"], [role="menuitem"]');
  for (var i = 0; i < els.length && markers.length < 100; i++) {
    var el = els[i];
    if (el.closest('footer, [role="contentinfo"]')) continue; // AUTH-22: keep in sync with PROBE_SCRIPT
    var name = (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 60);
    if (!name) continue;
    var role = el.getAttribute("role") || el.tagName.toLowerCase();
    var key = role + "|" + name;
    if (seen[key]) continue;
    seen[key] = true;
    markers.push({ role: role, name: name });
  }
  return markers;
}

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

// The rows (indexes) that show `wanted` as a whole value: the row's own text, one element's text, one run of text
// beside other elements, or one field's value, compared after collapsing whitespace and case. A row that says
// "Carol Ann" does not hold "Carol" (WF-7). The run of text is the compiler's unit too (entity_binding.py names a row by
// one text run, e.g. "Logged in as" in "<p>Logged in as <span>tomsmith</span></p>", BUILD-117 (8)).
// Run over every row at once (locator.evaluateAll): a field's value is not text, so no text filter may come first.
function rowsHoldingWholeValue(rows, wanted) {
  // {text, pin}: the one hit is marked here, so a page that changes before the read cannot swap it (MD-24).
  var pin = wanted && wanted.pin;
  if (pin) wanted = wanted.text;
  var norm = function (v) { return String(v || "").replace(/\s+/g, " ").trim().toLowerCase(); };
  var want = norm(wanted);
  var out = [];
  if (!want) return out;
  var ownRun = function (el) {
    var kids = el.childNodes || [];
    for (var k = 0; k < kids.length; k++) if (kids[k].nodeType === 3 && norm(kids[k].nodeValue) === want) return true;
    return false;
  };
  for (var r = 0; r < rows.length && r < 2000; r++) {
    var row = rows[r];
    var hit = norm(row.innerText || row.textContent) === want || ownRun(row);
    var els = !hit && typeof row.querySelectorAll === "function" ? row.querySelectorAll("*") : [];
    for (var i = 0; i < els.length && i < 500 && !hit; i++) {
      var el = els[i];
      var isField = /^(INPUT|TEXTAREA|SELECT)$/.test(String(el.tagName || ""));
      hit = norm(isField ? el.value : (el.innerText || el.textContent)) === want || (!isField && ownRun(el));
    }
    if (hit) out.push(r);
  }
  if (pin && out.length === 1) rows[out[0]].setAttribute(pin, "");
  return out;
}

// The rows (indexes) whose own words HOLD `wanted`, whole words and in order ("Amelia Brown" holds "amelia"; "Carol Ann"
// holds "carol" too, which is why only a person's "yes" turns this on: entity_binding.match "contains"). For a suggestion
// list: the row is the item, there is no cell inside it to compare. Case and spacing do not matter.
function rowsContainingValue(rows, wanted) {
  // {text, pin}: the one hit is marked here, so a page that changes before the read cannot swap it (MD-24).
  var pin = wanted && wanted.pin;
  if (pin) wanted = wanted.text;
  var norm = function (v) { return String(v || "").replace(/\s+/g, " ").trim().toLowerCase(); };
  var want = norm(wanted);
  var out = [];
  if (!want) return out;
  var esc = want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  var re = new RegExp("(^|[^\\p{L}\\p{N}_])" + esc + "($|[^\\p{L}\\p{N}_])", "u");
  for (var r = 0; r < rows.length && r < 2000; r++) {
    var row = rows[r];
    if (re.test(norm(row.innerText || row.textContent))) out.push(r);
  }
  if (pin && out.length === 1) rows[out[0]].setAttribute(pin, "");
  return out;
}

// The rows (indexes) that read exactly `wanted`, all of their words and no others: the row a person named from a list,
// or the one they picked while recording.
function rowsReading(rows, wanted) {
  // {text, pin}: the one hit is marked here, so a page that changes before the read cannot swap it (MD-24).
  var pin = wanted && wanted.pin;
  if (pin) wanted = wanted.text;
  var norm = function (v) { return String(v || "").replace(/\s+/g, " ").trim().toLowerCase(); };
  var want = norm(wanted);
  var out = [];
  for (var r = 0; want && r < rows.length && r < 2000; r++) if (norm(rows[r].innerText || rows[r].textContent) === want) out.push(r);
  if (pin && out.length === 1) rows[out[0]].setAttribute(pin, "");
  return out;
}

// The elements (indexes) whose caption is `wanted`: the words that stay beside a value when it changes ("stars",
// "Phone number"). The rule is the recorder's (recorder/bridge.js::captionOf); change one side and the shared test fails.
function elementsCaptioned(els, wanted) {
  // {text, pin}: the one hit is marked here, so a page that changes before the read cannot swap it (MD-24).
  var pin = wanted && wanted.pin;
  if (pin) wanted = wanted.text;
  function captionText(v) { return String(v || "").replace(/\s+/g, " ").trim(); }
  // What a node draws from: its shadow tree, what is slotted into it, or its own children.
  function captionKids(n) {
    var slotted = n.assignedNodes ? n.assignedNodes() : [];
    return n.shadowRoot ? n.shadowRoot.childNodes : slotted.length ? slotted : n.childNodes;
  }
  function captionShown(n) {
    if (n.nodeType !== 1 || /^(script|style|template|noscript|svg)$/i.test(n.tagName)) return false;
    var css = getComputedStyle(n);
    return css.display !== "none" && css.visibility !== "hidden";
  }
  // The separate runs of words shown in and under a node (two are enough: more than one is a box, not a label). A
  // button's words are not a caption.
  function captionRuns(n, top, out) {
    if (out.length > 1) return out;
    if (n.nodeType === 3) {
      if (/[\p{L}\p{N}]/u.test(n.nodeValue)) out.push(captionText(n.nodeValue));
      return out;
    }
    if (!captionShown(n) || (!top && (/^button$/i.test(n.tagName) || n.getAttribute("role") === "button"))) return out;
    var kids = captionKids(n);
    for (var i = 0; i < kids.length; i++) captionRuns(kids[i], false, out);
    return out;
  }
  // The one run of words right beside the value: before it, else after it. Never a box holding more than that run.
  function captionOf(el) {
    if (!captionRuns(el, true, []).length) return "";
    var up = function (n) { return n.assignedSlot || n.parentElement || (n.getRootNode && n.getRootNode().host) || null; };
    for (var n = el, p = up(el), hops = 0; p && hops < 8; n = p, p = up(p), hops++) {
      if (/^(body|html|h[1-6])$/i.test(p.tagName)) return "";
      var kids = Array.prototype.slice.call(captionKids(p));
      var at = kids.indexOf(n);
      if (at < 0) return "";
      var beside = [];
      for (var side = -1; side <= 1; side += 2) {
        for (var i = at + side; i >= 0 && i < kids.length; i += side) {
          var sib = kids[i];
          var runs = captionRuns(sib, false, []);
          if (runs.length) { beside.push([sib, runs]); break; }
          // An empty box like the value's own is an empty field: the words past it belong to it, not to this value.
          if (side < 0 && (sib.tagName === n.tagName || sib.tagName === el.tagName) && captionShown(sib)) return "";
        }
      }
      if (!beside.length) continue; // a wrapper that adds nothing
      for (var b = 0; b < beside.length; b++) {
        var words = beside[b][1][0];
        if (beside[b][1].length === 1 && !/^h[1-6]$/i.test(beside[b][0].tagName) && words.length <= 40
            && words.split(" ").length <= 4 && /\p{L}/u.test(words) && !/\d/.test(words)) return words;
      }
      return "";
    }
    return "";
  }
  // How often the words stand on their own on the page, titles and buttons aside. A field can be empty here while another
  // record's same field is not, so words that are there twice name nothing. A page too big to read counts as many.
  function captionCount(want) {
    var hits = 0, seen = 0;
    var walk = function (n) {
      if (++seen > 20000) return;
      if (n.nodeType === 3) {
        if (captionText(n.nodeValue).toLowerCase() === want) hits++;
        return;
      }
      if (!captionShown(n) || /^(button|h[1-6])$/i.test(n.tagName) || n.getAttribute("role") === "button") return;
      var kids = captionKids(n);
      for (var i = 0; i < kids.length; i++) walk(kids[i]);
    };
    walk(document.documentElement);
    return seen > 20000 ? Infinity : hits;
  }
  var want = captionText(wanted).toLowerCase();
  if (!want || !els.length) return [];
  // null = it cannot be told which: the words are there twice, or there are more elements than can be checked.
  if (els.length > 2000 || captionCount(want) > 1) return null;
  var out = [];
  for (var i = 0; i < els.length; i++) if (captionOf(els[i]).toLowerCase() === want) out.push(i);
  if (pin && out.length === 1) els[out[0]].setAttribute(pin, "");
  return out;
}

function pinElement(el, pin) { el.setAttribute(pin, ""); }

// How many lists the rows sit in (distinct parents). A row bound by its place ("always the first result") is taken only
// from a selector that is exactly one list on the page: two lists would make "the first" a guess.
function rowListCount(rows) {
  var parents = [];
  for (var r = 0; r < rows.length && r < 2000; r++) {
    if (parents.indexOf(rows[r].parentElement) === -1) parents.push(rows[r].parentElement);
  }
  return parents.length;
}

// How deep an element sits below the document (html = 1) and its tag: where a recorded absolute XPath passes through
// it (resolution.js::rowRelativeSignals).
function elementDepth(el) {
  var n = 0;
  for (var e = el; e; e = e.parentElement) n++;
  return { depth: n, tag: String(el.tagName || "").toLowerCase() };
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

// (agent_span) Runs inside the page. Numbers every visible interactive element and marks it so the runtime can find
// the very same element again. Passwords are never read; fields show at most a short current value.
function gatherCandidates(limit) {
  const SEL = 'a[href],button,input,select,textarea,[role="button"],[role="link"],[role="menuitem"],' +
    '[role="tab"],[role="option"],[role="checkbox"],[role="radio"],[onclick]';
  document.querySelectorAll("[data-conxa-span]").forEach((e) => e.removeAttribute("data-conxa-span"));
  const out = [];
  for (const el of document.querySelectorAll(SEL)) {
    if (out.length >= limit) break;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (!(r.width > 0 && r.height > 0) || st.visibility === "hidden" || st.display === "none") continue;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    const role = el.getAttribute("role") ||
      (tag === "a" ? "link" : tag === "button" ? "button" : tag === "select" ? "select" : tag === "textarea" ? "textbox" : type || "text");
    const name = (el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("placeholder") ||
      el.getAttribute("title") || el.getAttribute("name") || "").replace(/\s+/g, " ").trim().slice(0, 80);
    let host = "";
    if (tag === "a") { try { host = new URL(el.href, location.href).host; } catch (_) { host = ""; } }
    const field = tag === "input" || tag === "textarea" || tag === "select";
    const i = out.length;
    el.setAttribute("data-conxa-span", String(i));
    out.push({
      i, tag, role, type, name, host,
      testid: el.getAttribute("data-testid") || el.getAttribute("data-test-id") || "",
      in_dialog: !!el.closest('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]'),
      disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true",
      value: field && type !== "password" && type !== "file" ? String(el.value || "").slice(0, 40) : "",
    });
  }
  return out;
}

// Runs inside the page. The visible text, for the read_text action.
function visibleText(limit) {
  return String((document.body && document.body.innerText) || "").replace(/\n{3,}/g, "\n\n").slice(0, limit);
}

// Runs inside the page. The label of whatever has keyboard focus, so Enter cannot press a button the click rule
// would have refused.
function focusedLabel() {
  const el = document.activeElement;
  if (!el || el === document.body) return "";
  return String(el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("title") || "")
    .replace(/\s+/g, " ").trim().slice(0, 80);
}

// Page size as [width, height, devicePixelRatio].
function viewportSize() {
  return [window.innerWidth, window.innerHeight, window.devicePixelRatio, document.contentType];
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

function acceptsMultiple(el) {
  return el.multiple === true;
}

// The names of the files a file box holds now (null when it is not a file box).
function chosenFileNames(el) {
  return el && el.files ? Array.from(el.files).map((f) => f.name) : null;
}

function elementText(el) {
  return (el.innerText || el.textContent || "").trim();
}

// What sits at the clicked spot of a list row: the control there (or the element itself), its words, and how many
// controls share its cell; plus whether the row is the list's headings. Same reading as the compiler's
// compiler/first_row.py::_spot_facts, which made the facts a run is held to; change both. Null when nothing is there.
function rowSpotFacts(row, spot) {
  const CONTROLS = "a, button, input, select, textarea, [role=button], [role=link], [role=checkbox], [onclick]";
  const CELLS = "td, th, [role=gridcell], [role=cell]";
  const el = spot ? row.querySelector(spot) : row;
  if (!el) return null;
  const inside = [];
  for (let a = el; a; a = a.parentElement) { inside.push(a); if (a === row) break; }
  const at = inside.find((a) => a.matches(CONTROLS));
  const cell = inside.find((a) => a.matches(CELLS)) || row;
  const it = at || el;
  const image = it.querySelector("img[alt]");
  const around = [];
  const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) if (!it.contains(texts.currentNode)) around.push(texts.currentNode.nodeValue);
  const words = [it.getAttribute("aria-label"), it.textContent, it.getAttribute("title"), it.getAttribute("value"), image && image.getAttribute("alt")];
  const parts = Array.from(row.children);
  return {
    label: words.map((w) => String(w || "").replace(/\s+/g, " ").trim()).find(Boolean) || "",
    tag: it.tagName.toLowerCase(),
    role: it.getAttribute("role") || "",
    controls: cell.querySelectorAll(CONTROLS).length,
    cells: row.tagName === "TR" ? parts.length : 0,
    control: !!at,
    around: around.join(" ").replace(/\s+/g, " ").trim(),
    headings: parts.length > 0 && parts.every((c) => c.tagName === "TH" || c.getAttribute("role") === "columnheader"),
  };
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

function clipboardWrite(text) {
  return navigator.clipboard.writeText(text);
}

function clipboardRead() {
  return navigator.clipboard.readText();
}

function seedLocalStorage(entries) {
  for (const { name, value } of entries) {
    try { window.localStorage.setItem(name, value); } catch (_) {}
  }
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

function selectOptionLabels(el) {
  return el.tagName === "SELECT" ? Array.from(el.options, (o) => String(o.textContent || "")) : null;
}

// The heading a list row sits under, "" for none: what tells two rows with the same words apart.
function rowHeading(el) {
  const row = '[role="option"],[role="menuitem"],[role="menuitemradio"],option';
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
  const group = el.closest('optgroup,[role="group"]');
  if (group) {
    const id = group.getAttribute("aria-labelledby");
    const named = clean(group.getAttribute("label") || group.getAttribute("aria-label") || (id && (document.getElementById(id) || {}).textContent));
    if (named) return named;
  }
  for (let cur = el, depth = 0; cur && depth < 4 && !cur.matches('[role="listbox"],[role="menu"],select,body'); depth++, cur = cur.parentElement) {
    for (let before = cur.previousElementSibling; before; before = before.previousElementSibling) {
      if (before.matches(row) || before.querySelector(row)) continue;
      const text = clean(before.textContent);
      if (text && text.length <= 60) return text;
    }
  }
  return "";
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

// The file this tab is showing (a .txt report a link opened), saved as if the link had been a download (PG-02). The site
// is never asked again: a one-time link or a form would answer with something else. The bytes are the browser's own copy
// of the answer (`get`: a plain request made it, `headers`: what it said) or `body`, the same answer read by the caller.
// "saving" | "blank" (still loading) | "page" (a web page or an error, not a file) | "unreadable" (no exact copy here) |
// "reading" (a PDF with no kept copy, yet).
// The recorder runs the same function when it records the step (recorder/session_common.py::_SAVE_OPEN_FILE_JS).
async function saveOpenFile({ url, get, headers, body }) {
  if (location.href.startsWith("about:") || document.readyState !== "complete") return "blank";
  if (url && location.href.split("#")[0] !== url.split("#")[0]) return "blank";
  const type = String(document.contentType || "");
  const nav = performance.getEntriesByType("navigation")[0];
  if (/html|^(video|audio)\//i.test(type) || (nav && nav.responseStatus >= 400)) return "page";
  let bytes = null;
  if (body) {
    bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
    if (!/^image\/(?!svg)/i.test(type)) { // text reaches us decoded: put it back in the page's own encoding
      const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
      if (text.includes("\uFFFD")) return "unreadable";
      if (!/^utf-?8$/i.test(document.characterSet)) {
        const decoder = new TextDecoder(document.characterSet);
        const byteOf = new Map(Array.from({ length: 256 }, (_, b) => [decoder.decode(Uint8Array.of(b)), b]));
        for (let i = 0; i < text.length; i++) if (!byteOf.has(text[i])) return "unreadable";
        bytes = Uint8Array.from({ length: text.length }, (_, i) => byteOf.get(text[i]));
      }
      const size = headers["content-encoding"] ? 0 : Number(headers["content-length"]);
      if (size === bytes.length + 3) bytes = new Blob([Uint8Array.of(0xef, 0xbb, 0xbf), bytes]); // the mark decoding drops
      else if (size && size !== bytes.length) return "unreadable";
    }
  } else if (location.protocol === "blob:") {
    bytes = await fetch(location.href).then((r) => r.blob()).catch(() => null);
  } else if (get) {
    // The copy is locked while a viewer is still reading the file: then not now, rather than wait without end.
    const kept = await fetch(location.href, { cache: "only-if-cached", mode: "same-origin", signal: AbortSignal.timeout(2000) }).catch(() => null);
    const same = kept && (headers.date || headers.etag)
      && ["date", "etag", "last-modified", "content-length"].every((h) => (kept.headers.get(h) || "") === (headers[h] || ""));
    if (same) bytes = await kept.blob().catch(() => null);
  }
  const file = new Blob(bytes ? [bytes] : []);
  if (!file.size) return /pdf/i.test(type) ? "reading" : "unreadable"; // a PDF viewer gives no answer to read, only the kept copy
  if (/^\s*<(!doctype html|html)/i.test(await file.slice(0, 200).text())) return "page";
  const named = /filename\*?=(?:utf-8'')?"?([^";]+)/i.exec((headers || {})["content-disposition"] || "");
  let name = (named ? named[1] : location.pathname.split("/").pop()) || "file";
  try { name = decodeURIComponent(name); } catch (_) { /* not encoded: as it is */ }
  const kind = type.split(/[/+;]/)[1];
  const made = /\.(aspx?|ashx|php|jsp|do|cgi)$/i; // the page that made the file, not the file's own ending
  if (made.test(name) || !/\.[a-z0-9]{1,5}$/i.test(name)) name = `${name.replace(made, "")}.${kind === "plain" ? "txt" : kind}`;
  const link = document.createElementNS("http://www.w3.org/1999/xhtml", "a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  return "saving";
}

function tabName() {
  return window.name;
}

/** A frame element as the recorder describes it (recorder/session.py): what names it, and where it is. */
function frameAttrs(el) {
  const out = {};
  for (const name of ["id", "data-test-id", "data-selenium-test", "name", "title", "aria-label", "src"]) out[name] = el.getAttribute(name) || "";
  return out;
}
function frameRect(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left || 0, y: r.top || 0, w: r.width || 0, h: r.height || 0 };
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

// True while a shown list says it is still loading: aria-busy on it, in it or around it, or a line that only says so.
function listLoading(boxes) {
  return boxes.some((el) => el.getClientRects().length > 0 && (!!el.closest('[aria-busy="true"]') || !!el.querySelector('[aria-busy="true"]')
    || String(el.innerText || "").split("\n").some((l) => /^\s*(loading|searching)( more)?( results| suggestions| options)?\s*(\.*|\u2026)\s*$/i.test(l))));
}

module.exports = {
  popupWords,
  frameAttrs,
  frameRect,
  rowSpotFacts,
  anyBoxHoldsShown,
  rowHeading,
  shownValue,
  selectOptionLabels,
  isTextBox,
  popupCopyValue,
  markDateSource,
  hasContentUnder,
  rowsHoldingWholeValue,
  rowsContainingValue,
  rowsReading,
  rowListCount,
  elementsCaptioned,
  pinElement,
  elementDepth,
  countTextEnding,
  countTextOccurrences,
  countPageText,
  pageBlocks,
  screenTexts,
  armPrompt,
  armBoxShim,
  takeBoxes,
  disarmBoxShim,
  takePromptAnswered,
  extractDescriptor,
  rafStable,
  isDisabled,
  scrollBy,
  getScrollY,
  readFieldValue,
  readRows,
  cellByColumn,
  revealHoverPoints,
  armClickWitness,
  readClickWitness,
  pickSignature,
  coveringOwnLabel,
  coveredByOwnControl,
  listLoading,
  preStepSignature,
  settleSignature,
  environmentSignature,
  pageFingerprint,
  domInventory,
  inventoryEntryForElement,
  overlayProbe,
  dialogProbe,
  neutralPoint,
  faultProbe,
  completionProbe,
  INVENTORY_SELECTOR,
  scrollVirtualContainerStep,
  scrollDominantScrollableElement,
  passwordBoxProbe,
  signInViewProbe,
  pauseSignProbe,
  storageKeyCounts,
  originStorage,
  accountNameProbe,
  authDefinitionMarkersProbe,
  gatherCandidates,
  visibleText,
  focusedLabel,
  viewportSize,
  firstMouseMove,
  hideAds,
  holdsButtons,
  coverProbe,
  acceptsMultiple,
  chosenFileNames,
  elementText,
  clipboardWrite,
  clipboardRead,
  seedLocalStorage,
  noteTypedBox,
  typedBoxHolds,
  saveOpenFile,
  tabName,
};
