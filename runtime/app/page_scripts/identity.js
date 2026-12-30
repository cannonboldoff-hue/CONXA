"use strict";
// In-page: which element is which — descriptor, pin, inventory and candidates.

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

// Selector shared by domInventory() (top-level document) and inventoryEntryForElement() (a
// single element already matched inside a frame — see resolution/inventory.js's frame-scoped inventory helper).
// Duplicated as a literal string in both call sites below rather than a shared const: these
// functions are serialized via Function.prototype.toString() and re-parsed standalone in the
// browser page realm (see file header) — they cannot close over module-scope values.
const INVENTORY_SELECTOR =
  'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="menuitem"], [role="option"]';

// Interactive-element inventory — shared by resolution/inventory.js's early-failure snapshot and failure_response.js's
// post-cascade "current inventory" for Tier 3+ recovery context. Top-level document only; for a
// step whose target lives inside an iframe, resolution/inventory.js additionally gathers a frame-scoped inventory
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
// frame (resolution/inventory.js resolves the frame via rootCandidates()/frameLocator, then calls this via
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

function pinElement(el, pin) { el.setAttribute(pin, ""); }

// How deep an element sits below the document (html = 1) and its tag: where a recorded absolute XPath passes through
// it (resolution/resolve_step.js::rowRelativeSignals).
function elementDepth(el) {
  var n = 0;
  for (var e = el; e; e = e.parentElement) n++;
  return { depth: n, tag: String(el.tagName || "").toLowerCase() };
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

function elementText(el) {
  return (el.innerText || el.textContent || "").trim();
}

module.exports = {
  pinElement,
  elementDepth,
  extractDescriptor,
  domInventory,
  inventoryEntryForElement,
  INVENTORY_SELECTOR,
  gatherCandidates,
  elementText,
};
