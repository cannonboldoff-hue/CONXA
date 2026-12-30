/**
 * In-page capture bridge: runs inside the browser context.
 * Serializes the active element / event target and calls the Playwright binding
 * `__skillReport` with a JSON-serializable payload.
 */
(() => {
  if (window.__SKILL_BRIDGE_V1__) return;
  window.__SKILL_BRIDGE_V1__ = true;

  // One id per document this bridge lives in. Every event carries it, and the recorder reads it back when it saves a
  // page copy: a copy whose id differs from the event's was taken after the page changed under the action (a step
  // that navigated), so nothing on it says what that step did.
  const DOC_ID = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  window.__SKILL_DOC_ID__ = DOC_ID;

  const TRACE = !!(typeof window !== "undefined" && window.__SKILL_TRACE__);

  // Lightweight trace: fires only when __SKILL_TRACE__ is set.
  // Goes direct to __skillReport (or postMessage relay) — never calls report() to avoid recursion.
  function trace(kind, extra) {
    if (!TRACE) return;
    const t = { _trace: true, kind: String(kind), url: location.href, ts: Date.now() };
    if (extra) t.extra = extra;
    const fn = window["__skillReport"];
    if (typeof fn === "function") {
      try { fn(t); } catch (_e) {}
      return;
    }
    if (window !== window.top) {
      try { window.parent.postMessage({ __skillBridgeRelay__: true, payload: t }, "*"); } catch (_e) {}
    }
  }

  trace("bridge_init", { isTop: window === window.top, hasBinding: typeof window["__skillReport"] === "function" });

  // Diagnostic: list iframes that already exist when the bridge initialises in this document.
  if (TRACE) {
    try {
      const iframes = Array.from(document.querySelectorAll("iframe")).slice(0, 32).map(function(f) {
        return { src: f.getAttribute("src") || "", id: f.id || "", testId: f.getAttribute("data-test-id") || "", name: f.getAttribute("name") || "" };
      });
      trace("iframes_at_init", { count: iframes.length, items: iframes });
    } catch (_e) {}
  }

  // Diagnostic: watch for <iframe> elements added to this document after init.
  if (TRACE) {
    try {
      const mo = new MutationObserver(function(records) {
        for (var i = 0; i < records.length; i++) {
          var addedNodes = records[i].addedNodes;
          for (var j = 0; j < addedNodes.length; j++) {
            var node = addedNodes[j];
            if (node && node.nodeType === 1 && node.tagName === "IFRAME") {
              trace("iframe_added", { src: node.getAttribute("src") || "", id: node.id || "", testId: node.getAttribute("data-test-id") || "" });
            }
          }
        }
      });
      mo.observe(document.documentElement || document, { childList: true, subtree: true });
    } catch (_e) {}
  }

  // Document-scoped listener registry: HubSpot's micro-frontend pattern replaces iframe
  // document content via document.open()/write() instead of navigating a new document, which
  // means add_init_script (real-navigation-only) never re-runs and the old, wiped-out listener
  // set is gone. Collecting registrations here (instead of registering them directly at each
  // addEventListener call-site below) lets installDocumentListeners() re-attach the exact same
  // set on demand — once at initial bridge init, and again from the open/write/writeln patch
  // below every time the document's content is swapped.
  const _docListeners = [];
  // Provenance: a DOM event is only evidence that the PERSON acted when the browser itself made
  // it (ev.isTrusted). Page script (el.click(), dispatchEvent, a widget auto-clicking its own
  // button) fires untrusted events through the same listeners. The one wrapper every listener
  // goes through records the trust of the event being handled, so serializeTarget can stamp
  // `origin` on the payload it builds synchronously inside that handler. Outside any handler
  // (timers, deferred flushes) it is null and no origin is stamped (= treated as human).
  let _evTrusted = null;
  function onDoc(type, handler, options) {
    const wrapped = function (ev) {
      _evTrusted = ev && typeof ev.isTrusted === "boolean" ? ev.isTrusted : null;
      trace("event_trust", { type, isTrusted: _evTrusted, detail: ev && ev.detail });
      try {
        return handler.apply(this, arguments);
      } finally {
        _evTrusted = null;
      }
    };
    _docListeners.push([type, wrapped, options]);
  }
  function installDocumentListeners() {
    for (const [type, handler, options] of _docListeners) {
      try { document.removeEventListener(type, handler, options); } catch (_e) {}
      document.addEventListener(type, handler, options);
    }
    // Kept for the pump loop's diagnostics/backstop (see session.py) — no longer the sole
    // signal a reinstall is needed; the prototype patch below is now primary.
    document.__SKILL_BRIDGE_DOC_V1__ = true;
    // Return value lets session.py's reinstall-backstop call confirm real listeners were
    // actually (re)attached, not just that this function ran without throwing — a frame whose
    // own onDoc(...) registrations never ran (e.g. the script errored before reaching them)
    // would otherwise report success while attaching zero listeners.
    announceReady();
    return _docListeners.length;
  }
  // Tell the recorder this frame's bridge is installed, so it does not have to ask. Only the
  // binding identifies WHICH frame is speaking (a postMessage relay would arrive as the top
  // frame), so with no binding here nothing is sent and the recorder falls back to checking.
  function announceReady() {
    const fn = window["__skillReport"];
    if (typeof fn !== "function") return;
    try { fn({ _bridge_ready: true }); } catch (_e) {}
  }
  // Exposed so session.py's pump-loop backstop can trigger a reinstall directly instead of
  // re-running (and silently no-oping on) the whole bridge script.
  window.__SKILL_REINSTALL_DOC__ = installDocumentListeners;

  // Always-on (not TRACE-gated): patch Document.prototype.open/write/writeln so a document
  // content swap re-attaches our listeners immediately, synchronously, in-page — no round trip,
  // no poll cadence, no race window. Patched on the prototype (not the document instance)
  // because an instance-level override is exactly what document.open() discards; the prototype
  // belongs to the persistent window realm and survives the swap.
  if (document && !document.__SKILL_OPEN_HOOKED__) {
    try {
      document.__SKILL_OPEN_HOOKED__ = true;
      const proto = Document.prototype;
      const _origOpen = proto.open;
      const _origWrite = proto.write;
      const _origWriteln = proto.writeln;
      proto.open = function () {
        trace("document_open", { url: location.href });
        const ret = _origOpen.apply(this, arguments);
        installDocumentListeners();
        return ret;
      };
      proto.write = function (s) {
        trace("document_write", { len: (s && s.length) || 0 });
        const ret = _origWrite.apply(this, arguments);
        installDocumentListeners();
        return ret;
      };
      proto.writeln = function (s) {
        trace("document_write", { len: (s && s.length) || 0 });
        const ret = _origWriteln.apply(this, arguments);
        installDocumentListeners();
        return ret;
      };
    } catch (_e) {}
  }

  // Recursive relay: every frame (not just top) listens for __skillBridgeRelay__ messages
  // from child iframes, applies that child's bbox offset, then either delivers to
  // __skillReport (top frame) or forwards to its own parent (intermediate frames).
  // This handles arbitrarily nested cross-origin iframe chains (top → A → B → …).
  window.addEventListener("message", function (ev) {
    if (!ev.data || !ev.data.__skillBridgeRelay__) return;
    const relayPayload = ev.data.payload;
    try {
      const iframes = document.querySelectorAll("iframe");
      for (const f of iframes) {
        if (f.contentWindow === ev.source) {
          const r = f.getBoundingClientRect();
          const vp = relayPayload.visual_placeholder;
          if (vp && vp.bbox) {
            vp.bbox.x = (vp.bbox.x || 0) + Math.round(r.left);
            vp.bbox.y = (vp.bbox.y || 0) + Math.round(r.top);
          }
          break;
        }
      }
    } catch (_e) {}
    if (window === window.top) {
      const fn = window["__skillReport"];
      if (typeof fn === "function") fn(relayPayload);
    } else {
      try {
        window.parent.postMessage({ __skillBridgeRelay__: true, payload: relayPayload }, "*");
      } catch (_e) {}
    }
  });

  const CAP =
    typeof window !== "undefined" && window.__SKILL_CAPTURE_PROFILE__
      ? window.__SKILL_CAPTURE_PROFILE__
      : {};
  const cssDepthMax = Number(CAP.css_path_max_depth) > 0 ? Number(CAP.css_path_max_depth) : 8;
  const xpathDepthMax = Number(CAP.xpath_max_depth) > 0 ? Number(CAP.xpath_max_depth) : 10;
  const anchorCandMax = Number(CAP.anchor_candidates_max) > 0 ? Number(CAP.anchor_candidates_max) : 40;
  const classSliceMax = Number(CAP.class_slice_max) >= 0 ? Number(CAP.class_slice_max) : 2;
  const safeTextMaxEl = Number(CAP.safe_text_max) > 0 ? Number(CAP.safe_text_max) : 120;
  const pageFpMax = Number(CAP.page_fingerprint_slice) > 0 ? Number(CAP.page_fingerprint_slice) : 4000;
  const siblingsMax = Number(CAP.siblings_summarize_max) > 0 ? Number(CAP.siblings_summarize_max) : 6;
  const inputDebounceMs = Number(CAP.input_debounce_ms) > 0 ? Number(CAP.input_debounce_ms) : 350;
  const scrollDebounceMs = Number(CAP.scroll_debounce_ms) > 0 ? Number(CAP.scroll_debounce_ms) : 220;
  const clickSettleQuietMs = Number(CAP.click_settle_quiet_ms) > 0 ? Number(CAP.click_settle_quiet_ms) : 20;
  const clickSettleMaxMs = Number(CAP.click_settle_max_ms) > 0 ? Number(CAP.click_settle_max_ms) : 250;
  // Proof of Done: after an action that starts work (an upload, a Save/Send/Import click) the page may
  // show a progress window and, much later, "complete". Keep watching only while such progress is on
  // screen (so an ordinary Save adds no delay), up to this ceiling, so the compiler can see what the app
  // displayed when the work FINISHED. A tray that matters is already on screen once the ordinary settle
  // above has passed (it IS a DOM change), so progress is looked for once and not waited for: an
  // ordinary Save must report as fast as it always did.
  const postWatchMaxMs = Number(CAP.post_watch_max_ms) > 0 ? Number(CAP.post_watch_max_ms) : 15000;
  const postWatchQuietMs = Number(CAP.post_watch_quiet_ms) > 0 ? Number(CAP.post_watch_quiet_ms) : 1500;
  function djb2(str) {
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = (hash * 33) ^ str.charCodeAt(i);
    }
    return (hash >>> 0).toString(16);
  }

  function pageFingerprint() {
    const href = location.href;
    const title = document.title || "";
    const text = (document.documentElement && document.documentElement.innerText) || "";
    const norm = text.replace(/\s+/g, " ").trim().slice(0, pageFpMax);
    return `${href}|${title}|${djb2(norm)}`;
  }

  function safeText(el, maxLen) {
    if (!el || !el.innerText) return "";
    return String(el.innerText).replace(/\s+/g, " ").trim().slice(0, maxLen);
  }

  // Walks getRootNode().host repeatedly to collect every shadow boundary crossed on the way up
  // from el. A component like <sl-button>Primary</sl-button> renders a shadow-internal
  // <button> whose own innerText/aria-label are empty — the visible label only exists on the
  // light-DOM host — so callers needing the element's real accessible name/text must fall back
  // to shadowHostChain(el)[0].host once own-element signals come back empty.
  function shadowHostChain(el) {
    const chain = [];
    let node = el;
    let hops = 0;
    while (node && hops < 10) {
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (!root || !root.host) break;
      const host = root.host;
      const tag = (host.tagName || "").toLowerCase();
      chain.push({ host: tag + (host.id ? `#${host.id}` : ""), mode: root.mode || "open" });
      node = host;
      hops += 1;
    }
    return chain;
  }

  // The title of the section the element sits in: the last heading before it in the page, its outermost shadow host
  // standing in for it. Two identical widgets in different sections ("Toggle Me" under "Details" and under "Customizing
  // the Summary Icon", WF-2 Segment J) differ only here. The same rule runs on replay (runtime page_scripts.sectionHeading).
  function sectionHeading(el) {
    let node = el;
    for (let hops = 0; node && hops < 10; hops++) {
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      if (!root || !root.host) break;
      node = root.host;
    }
    if (!node || typeof node.compareDocumentPosition !== "function") return "";
    const heads = document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]");
    let near = "";
    for (let i = 0; i < heads.length && i < 1000; i++) {
      const h = heads[i];
      if (h === node || h.contains(node)) continue;
      if (h.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) near = h.textContent || "";
      else break;
    }
    return String(near).replace(/\s+/g, " ").trim().slice(0, 80);
  }

  // How the form a submit control belongs to sends its data ("get" or "post"); "" for anything that is not a submit
  // control. A form with no method attribute is a GET form, as in the browser.
  function formMethod(el) {
    try {
      const tag = (el.tagName || "").toLowerCase();
      const type = (el.getAttribute("type") || "").toLowerCase();
      const submits = (tag === "button" && (type === "" || type === "submit")) || (tag === "input" && (type === "submit" || type === "image"));
      const form = submits && (el.form || el.closest("form"));
      if (!form) return "";
      return (form.getAttribute("method") || "get").toLowerCase() === "post" ? "post" : "get";
    } catch (_e) {
      return "";
    }
  }

  // A link that only goes to another page (a real address, no script action such as data-method), and a control that
  // only opens a menu or panel (T-BUG-03): neither changes anything by itself.
  function linkGet(el) {
    try {
      const a = el.closest && el.closest("a[href]");
      const href = a ? (a.getAttribute("href") || "").trim() : "";
      return !!href && href.charAt(0) !== "#" && !/^javascript:/i.test(href) && !a.hasAttribute("data-method");
    } catch (_e) {
      return false;
    }
  }
  function opensPopup(el) {
    try {
      return !!(el.closest && el.closest('[aria-haspopup],[role="menuitem"],[role="menuitemradio"],[role="tab"]'));
    } catch (_e) {
      return false;
    }
  }

  // The header of the table column a cell sits in ("Email"): a value read from a cell is named for its column.
  // shortcut: a header that spans columns is matched by cell index, so it can be off by one; the person can rename it.
  function columnHeader(el) {
    try {
      const cell = el.closest && el.closest("td,th");
      const table = cell && cell.closest("table");
      if (!cell || !table) return "";
      const row = table.querySelector("thead tr") || table.querySelector("tr");
      const head = row && row.cells && row.cells[cell.cellIndex];
      if (!head || head === cell) return "";
      return String(head.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
    } catch (_e) {
      return "";
    }
  }

  // The words that stay beside a value when it changes ("stars", "Phone number"): what is left of the smallest box that
  // holds more than the value. The same rule finds the value on replay (runtime page_scripts/rows.js::elementsCaptioned).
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

  // The caption of a picked value, only when it names this value and no other of its kind on the page, and is not the
  // page's own name (MD-12, MD-14).
  function valueCaption(el) {
    try {
      const words = captionOf(el);
      const want = words.toLowerCase();
      if (!want || (document.title || "").toLowerCase().includes(want) || captionCount(want) !== 1) return "";
      let hits = 0, seen = 0;
      const walk = (root) => {
        for (const x of root.querySelectorAll("*")) {
          if (x.shadowRoot) walk(x.shadowRoot);
          if (x.tagName === el.tagName && x.getClientRects().length && getComputedStyle(x).visibility !== "hidden") {
            seen++;
            if (captionOf(x).toLowerCase() === want) hits++;
          }
        }
      };
      walk(document);
      return hits === 1 && seen <= 2000 ? words : "";
    } catch (_e) {
      return "";
    }
  }

  function nodeAsElement(node) {
    if (!node) return null;
    if (node.nodeType === 1) return node;
    if (node.parentElement && node.parentElement.nodeType === 1) return node.parentElement;
    if (node.host && node.host.nodeType === 1) return node.host;
    return null;
  }

  function eventTargetFromPath(ev) {
    if (ev && typeof ev.composedPath === "function") {
      const path = ev.composedPath();
      for (const node of path) {
        const el = nodeAsElement(node);
        if (el && el !== document.documentElement && el !== document.body) return el;
      }
    }
    return nodeAsElement(ev && ev.target);
  }

  function parentOrHost(el) {
    if (!el || el.nodeType !== 1) return null;
    return el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
  }

  function cssEscapeIdent(s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => "\\" + c);
  }

  function nodeRole(n) {
    return ((n && n.getAttribute && n.getAttribute("role")) || "").toLowerCase();
  }

  function inputTypeOf(el) {
    return ((el && el.getAttribute && el.getAttribute("type")) || "").toLowerCase();
  }

  function isTextInputType(type) {
    const t = (type || "text").toLowerCase();
    return ["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"].indexOf(t) < 0;
  }

  function isContentEditableNode(el) {
    if (!el || !el.getAttribute) return false;
    const attr = el.getAttribute("contenteditable");
    return el.isContentEditable || attr === "" || attr === "true" || attr === "plaintext-only";
  }

  function isEditableNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "textarea" || tag === "select") return true;
    if (tag === "input") return isTextInputType(inputTypeOf(el));
    if (isContentEditableNode(el)) return true;
    const r = nodeRole(el);
    return r === "textbox" || r === "searchbox" || r === "combobox";
  }

  function findEditableDescendant(root, depth) {
    if (!root || depth > 3) return null;
    if (root.nodeType !== 1 && root.nodeType !== 11) return null;
    if (root.shadowRoot) {
      const shadowHit = findEditableDescendant(root.shadowRoot, depth + 1);
      if (shadowHit) return shadowHit;
    }
    const queryRoot = root.querySelectorAll ? root : null;
    if (!queryRoot) return null;
    const candidates = queryRoot.querySelectorAll(
      'input,textarea,select,[contenteditable],[role="textbox"],[role="searchbox"],[role="combobox"]'
    );
    for (const candidate of candidates) {
      if (isEditableNode(candidate)) return candidate;
      if (candidate.shadowRoot) {
        const shadowNested = findEditableDescendant(candidate.shadowRoot, depth + 1);
        if (shadowNested) return shadowNested;
      }
    }
    return null;
  }

  function resolveEditableTarget(el) {
    if (!el || el.nodeType !== 1) return null;
    if (isEditableNode(el)) {
      if (nodeRole(el) === "combobox") {
        return findEditableDescendant(el, 0) || el;
      }
      return el;
    }
    const direct = findEditableDescendant(el, 0);
    if (direct) return direct;
    let cur = parentOrHost(el);
    for (let depth = 0; depth < 14 && cur; depth++) {
      if (isEditableNode(cur)) {
        if (nodeRole(cur) === "combobox") {
          return findEditableDescendant(cur, 0) || cur;
        }
        return cur;
      }
      if (nodeRole(cur) === "combobox") {
        const nested = findEditableDescendant(cur, 0);
        if (nested) return nested;
      }
      const tag = cur.tagName ? cur.tagName.toLowerCase() : "";
      if (tag === "body" || tag === "html") break;
      cur = parentOrHost(cur);
    }
    return null;
  }

  function readEditableValue(el) {
    if (!el) return "";
    const nested = nodeRole(el) === "combobox" ? findEditableDescendant(el, 0) : null;
    const target = nested || el;
    if ("value" in target) return target.value == null ? "" : String(target.value);
    const ariaValue = target.getAttribute && (target.getAttribute("aria-valuetext") || target.getAttribute("aria-value"));
    if (ariaValue != null) return String(ariaValue);
    return String(target.innerText || target.textContent || "");
  }

  function isSensitiveEditable(el) {
    if (!el || !el.getAttribute) return false;
    if (inputTypeOf(el) === "password") return true;
    const haystack = [
      el.getAttribute("autocomplete"),
      el.getAttribute("name"),
      el.getAttribute("id"),
      el.getAttribute("aria-label"),
      el.getAttribute("placeholder"),
    ].join(" ").toLowerCase();
    return /\b(pass(word|code|phrase)?|otp|secret)\b/.test(haystack);
  }

  function editableComparisonValue(el) {
    const raw = readEditableValue(el);
    if (isSensitiveEditable(el)) return `sensitive:${String(raw).length}`;
    return String(raw);
  }

  // ARIA roles that name an INDIVIDUAL activatable control or item — the thing a user actually
  // clicks. Container roles (grid, listbox, menu, tree, radiogroup) are deliberately absent: a
  // click lands on the item, and treating the container as the target would record the wrong
  // element. `gridcell` is what a calendar day cell carries (react-datepicker renders
  // `<div role="gridcell" tabindex="-1">`); without it, resolveMeaningfulTarget walked past the
  // day, found no interactive ancestor and returned null, so the click that actually COMMITS a
  // date was never recorded. The run replayed as "open picker, change year, change month" with
  // no day pick — the calendar visibly moved and the field kept its original date. The
  // tabindex check below cannot cover these: roving-tabindex widgets give every unfocused item
  // tabindex="-1" by design.
  const INTERACTIVE_ROLES = [
    "button", "link", "textbox", "searchbox", "checkbox", "radio", "switch", "tab",
    "menuitem", "menuitemcheckbox", "menuitemradio", "option", "combobox",
    "gridcell", "treeitem", "spinbutton", "slider",
  ];

  // A container that only qualifies via the tabindex fallback below (line ~357) can still be
  // the WRONG target: jQuery UI's Menu widget puts tabindex="0" on the <ul> itself while each
  // item's clickable node is tabindex="-1" (isInteractiveNode rejects it), so the walk in
  // resolveMeaningfulTarget would otherwise return the whole list instead of the clicked item.
  // When that happens, prefer the nearest item ancestor of the ORIGINAL click target.
  const ITEM_SELECTOR = "li,[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=treeitem],[role=gridcell]";
  const CONTAINER_SELECTOR = "ul,ol,[role=listbox],[role=menu],[role=menubar],[role=tree],[role=grid],[role=radiogroup]";

  function isInteractiveNode(n) {
    if (!n || n.nodeType !== 1) return false;
    const tag = n.tagName.toLowerCase();
    if (tag === "button" || tag === "a" || tag === "input" || tag === "textarea" || tag === "select") {
      return true;
    }
    const r = ((n.getAttribute && n.getAttribute("role")) || "").toLowerCase();
    if (INTERACTIVE_ROLES.indexOf(r) >= 0) {
      return true;
    }
    if (tag === "label" && n.htmlFor) return true;
    // A column title of a table: a script (tablesorter, a grid library) sorts on it, leaving no attribute, no pointing hand
    // and no tab stop to tell it by, so the sort click was never recorded (BUG-44).
    if ((tag === "th" && (n.closest("thead") || n.getAttribute("scope") === "col")) || r === "columnheader") return true;
    if (isEditableNode(n)) return true;
    if (n.hasAttribute && (n.hasAttribute("onclick") || n.hasAttribute("aria-haspopup") || n.hasAttribute("aria-expanded") || n.hasAttribute("aria-controls"))) {
      return true;
    }
    const tabIndex = n.getAttribute && n.getAttribute("tabindex");
    if (tabIndex !== null && tabIndex !== "-1") return true;
    if ((tag === "div" || tag === "span") && n.getAttribute && n.getAttribute("data-action")) return true;
    // An icon button a framework wires up in script (React onClick leaves no attribute): it shows the pointing hand and
    // names itself (title / aria-label), which is how a person knows it is a button and what the step is called.
    // demoqa's row trash icon (<span title="Delete"><svg>) was dropped as "a click on something that is not a control".
    // Only when no real control holds it: a titled icon inside a <button>/<a> must still record that button/link.
    if (n.getAttribute && (n.getAttribute("title") || n.getAttribute("aria-label"))) {
      try {
        const holder = n.parentElement && n.parentElement.closest(
          "button, a[href], input, select, textarea, [role=button], [role=link], [role=menuitem], [role=tab], [role=option]");
        if (!holder && getComputedStyle(n).cursor === "pointer") return true;
      } catch (_e) {}
    }
    // Short plain text with its OWN pointing hand (cursor differs from its parent's, so a card's children that merely
    // inherit it never count), e.g. an ad's <p>Close</p> wired in script. Text-less hand areas (an underlay) stay dropped.
    try {
      if (getComputedStyle(n).cursor === "pointer" && n.parentElement && getComputedStyle(n.parentElement).cursor !== "pointer") {
        const len = (n.innerText || "").trim().length;
        if (len >= 1 && len <= 40 && !n.parentElement.closest(
          "button, a[href], input, select, textarea, [role=button], [role=link], [role=menuitem], [role=tab], [role=option]")) return true;
      }
    } catch (_e) {}
    return false;
  }

  /** Resolve clicks on svg/path/shallow divs to the control the user meant (button, link, input, …). */
  function resolveMeaningfulTarget(el) {
    if (!el || el.nodeType !== 1) return null;
    let cur = el;
    for (let depth = 0; depth < 14 && cur; depth++) {
      if (isInteractiveNode(cur)) {
        if (cur.matches && cur.matches(CONTAINER_SELECTOR)) {
          // The tabindex fallback in isInteractiveNode can accept a list/menu container
          // (e.g. jQuery UI's <ul tabindex="0">) whose items are tabindex="-1" and match
          // nothing themselves. Prefer the clicked item within it, if there is one.
          const item = el.closest && el.closest(ITEM_SELECTOR);
          if (item && cur.contains(item)) return item;
        }
        return cur;
      }
      const tag = cur.tagName ? cur.tagName.toLowerCase() : "";
      if (tag === "body" || tag === "html") break;
      cur = parentOrHost(cur);
    }
    return null;
  }

  // A class that names what the element is doing right now ("oxd-input--focus", "Mui-focused", "active"): it is there
  // while the person types and gone on a fresh page, so it is never part of an address. Mirrors
  // selector_filters.py::_STATE_CLASS_RE (which also cleans recordings made before this).
  const _STATE_WORDS = "focus|focused|focus-visible|focus-within|hover|hovered|active|selected|disabled|expanded|collapsed|" +
    "open|opened|closed|checked|pressed|loading|dragging|current|visited|invalid|valid|dirty|touched|pristine|error|filled|has-value|empty";
  const _STATE_CLASS_RE = new RegExp("^(?:(?:is|has|state)-)?(?:" + _STATE_WORDS + ")$|--(?:" + _STATE_WORDS + ")$|" +
    "[-_](?:focus|focused|hover|hovered|active|selected|checked|pressed|expanded|disabled)$", "i");
  function isStateClass(c) { return _STATE_CLASS_RE.test(c); }

  function buildCssPath(el) {
    if (!el || el.nodeType !== 1) return "";
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < cssDepthMax) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        part = "#" + cssEscapeIdent(cur.id);
        parts.unshift(part);
        break;
      }
      if (cur.classList && cur.classList.length) {
        const cls = Array.from(cur.classList)
          .filter((c) => !isStateClass(c))
          .slice(0, classSliceMax)
          .map((c) => "." + cssEscapeIdent(c))
          .join("");
        part += cls;
      }
      const parent = cur.parentElement;
      if (parent) {
        const sameTagSiblings = Array.from(parent.children).filter(
          (n) => n.tagName === cur.tagName
        );
        if (sameTagSiblings.length > 1) {
          const idx = sameTagSiblings.indexOf(cur) + 1;
          part += `:nth-of-type(${idx})`;
        }
      }
      parts.unshift(part);
      cur = parent;
      depth++;
    }
    return parts.join(" > ");
  }

  function buildXPath(el) {
    if (!el || el.nodeType !== 1) return "";
    const segs = [];
    let node = el;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < xpathDepthMax) {
      let ix = 1;
      let sib = node.previousElementSibling;
      while (sib) {
        if (sib.tagName === node.tagName) ix++;
        sib = sib.previousElementSibling;
      }
      segs.unshift(`${node.tagName.toLowerCase()}[${ix}]`);
      node = node.parentElement;
      depth++;
    }
    // `/a/b/c` is an ABSOLUTE XPath — it only matches when the first segment is the document
    // element. The walk above stops at xpathDepthMax, so for any element deeper than the cap we
    // were emitting a relative path wearing an absolute prefix, which matches nothing, ever
    // (react-datepicker's year <select> compiled to `/div[2]/div[2]/…`: 0 matches). Only claim
    // absolute when we actually reached the root; otherwise `//` anchors it as a descendant path.
    const reachedRoot = !node || node.nodeType !== 1;
    return (reachedRoot ? "/" : "//") + segs.join("/");
  }

  // A <select>'s innerText is its concatenated <option> list, not visible page text. Playwright's
  // text engine never matches a <select> by its options, so a text selector built from one is a
  // guaranteed miss that still occupies the bundle's highest-durability slot. Same reasoning as
  // identity_bundle.py's _NAME_FROM_CONTENT_ROLES gate, applied to the text channel.
  // Same set, and the same tag-or-role gate, as identity_bundle.py and resolver.js (a parity test
  // reads all three).
  const OPTION_CONTENT_TAGS = { select: 1, datalist: 1, optgroup: 1, combobox: 1, listbox: 1 };

  function buildTextSelector(el) {
    if (!el || !el.tagName) return "";
    if (OPTION_CONTENT_TAGS[el.tagName.toLowerCase()]) return "";
    if (OPTION_CONTENT_TAGS[String(el.getAttribute("role") || "").toLowerCase()]) return "";
    // Read one char past the cap so an over-long text is detectable rather than silently cut.
    const raw = safeText(el, 81);
    if (!raw) return "";
    // `text="…"` is an EXACT match in Playwright's grammar, so a truncated string can never
    // match the element it came from. Emit nothing rather than a selector that cannot resolve.
    if (raw.length > 80) return "";
    // Playwright reads an element's text node by node, with no layout spacing; innerText puts a space between flex/inline-block
    // children ("Create ( control ⌃ enter ⏎ )", EZ-34). Where the two differ the exact match can never hit: emit nothing.
    if (String(el.textContent || "").replace(/\s+/g, " ").trim() !== raw) return "";
    const esc = raw.replace(/"/g, '\\"');
    return `text="${esc}"`;
  }

  // Bounded identity attributes for IdentityBundle's named-attr engine. Mirrors
  // compiler/named_attrs.py + stable_hash._SKIP_ATTRS: role + stable data-*, never
  // testid (separate engine) or transient state. Cap keeps the event payload small.
  const IDENTITY_SKIP_ATTRS = {
    "class": 1, "style": 1, "tabindex": 1,
    "aria-expanded": 1, "aria-selected": 1, "aria-checked": 1, "aria-disabled": 1,
    "aria-pressed": 1, "aria-current": 1, "aria-busy": 1,
    "data-state": 1, "data-active": 1, "data-focus": 1, "data-open": 1,
  };
  const IDENTITY_TESTID_ATTRS = { "data-testid": 1, "data-test-id": 1, "data-test": 1, "data-cy": 1 };
  const IDENTITY_ATTR_CAP = 12;
  const IDENTITY_ATTR_MAX_VALUE = 64;
  const IDENTITY_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const IDENTITY_LONG_HEX_RE = /^[0-9a-f]{16,}$/i;
  const IDENTITY_ATTR_PREF = ["role", "data-key", "data-command", "data-action", "data-value"];

  function isStableAttrValue(v) {
    if (!v || v.length > IDENTITY_ATTR_MAX_VALUE) return false;
    if (IDENTITY_UUID_RE.test(v) || IDENTITY_LONG_HEX_RE.test(v)) return false;
    if (
      v.length >= 16 && !/\s/.test(v) &&
      /[A-Za-z]/.test(v) && /\d/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v) &&
      /^[A-Za-z0-9_\-]+$/.test(v)
    ) {
      return false;
    }
    return true;
  }

  function collectIdentityAttrs(el) {
    const pending = [];
    if (!el || !el.attributes) return {};
    for (let i = 0; i < el.attributes.length; i++) {
      const a = el.attributes[i];
      const k = String(a.name || "").toLowerCase();
      if (IDENTITY_SKIP_ATTRS[k] || IDENTITY_TESTID_ATTRS[k]) continue;
      if (k !== "role" && k.indexOf("data-") !== 0) continue;
      const v = String(a.value || "").trim();
      if (!isStableAttrValue(v)) continue;
      pending.push([k, v]);
    }
    pending.sort((a, b) => {
      const ia = IDENTITY_ATTR_PREF.indexOf(a[0]);
      const ib = IDENTITY_ATTR_PREF.indexOf(b[0]);
      const ra = ia === -1 ? 99 : ia;
      const rb = ib === -1 ? 99 : ib;
      if (ra !== rb) return ra - rb;
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    const out = {};
    for (let i = 0; i < pending.length && i < IDENTITY_ATTR_CAP; i++) {
      out[pending[i][0]] = pending[i][1];
    }
    return out;
  }

  // Stable selector: data-testid > aria-label > name > placeholder > text
  // Priority order matches runtime fingerprint scoring weights.
  function buildStableSelector(el) {
    const testIdAttr =
      el.hasAttribute("data-testid")  ? "data-testid"  :
      el.hasAttribute("data-test-id") ? "data-test-id" :
      el.hasAttribute("data-test")    ? "data-test"    :
      el.hasAttribute("data-cy")      ? "data-cy"      : null;
    if (testIdAttr) { const testId = el.getAttribute(testIdAttr); return `[${testIdAttr}="${testId}"]`; }
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) return `[aria-label="${ariaLabel.replace(/"/g, '\\"')}"]`;
    const name = el.getAttribute("name");
    if (name) {
      const tag = el.tagName.toLowerCase();
      return `${tag}[name="${name.replace(/"/g, '\\"')}"]`;
    }
    return null;
  }

  function implicitAriaRole(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "input") {
      const t = (el.getAttribute("type") || "text").toLowerCase();
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      if (t === "range") return "slider";
      if (t === "submit" || t === "button" || t === "reset" || t === "file") return "button"; // a file input is a button, not a text box
      if (t === "search") return "searchbox";
      if (t === "number") return "spinbutton";
      return "textbox";
    }
    if (tag === "textarea") return "textbox";
    if (tag === "select") return el.hasAttribute("multiple") ? "listbox" : "combobox";
    if (tag === "button") return "button";
    if (tag === "a" && el.hasAttribute("href")) return "link";
    return null;
  }

  function buildAriaSelector(el) {
    // Try stable selector first
    const stable = buildStableSelector(el);
    if (stable) return stable;
    const explicitRole = el.getAttribute("role");
    const nonSemanticTags = { path: 1, svg: 1, g: 1, div: 1, span: 1, input: 1, textarea: 1, select: 1 };
    const role = explicitRole || implicitAriaRole(el);
    if (!role || nonSemanticTags[role]) return null;
    // Do NOT use safeText here: CSS [name=...] matches the HTML name attribute,
    // not element text content. Using text content produced selectors like
    // [role="button"][name="New"] that never match native <button> elements
    // whose role is implicit and whose text is not a name= attribute.
    // Text-content-based resolution is handled by the text_based and role
    // signals in identity_bundle (compiler/identity_bundle.py).
    const name =
      el.getAttribute("aria-label") ||
      el.getAttribute("name") ||
      el.getAttribute("placeholder");
    if (!name) return null;
    const esc = name.replace(/"/g, '\\"');
    return `[role="${role}"][name="${esc}"]`;
  }

  function nearestForm(el) {
    let n = el;
    while (n) {
      if (n.tagName && n.tagName.toLowerCase() === "form") {
        const id = n.id ? "#" + n.id : "";
        const nm = n.getAttribute("name") || "";
        return `form${id}${nm ? "[name=" + JSON.stringify(nm) + "]" : ""}`;
      }
      n = n.parentElement;
    }
    return null;
  }

  function parentSummary(el) {
    const p = el && el.parentElement;
    if (!p) return "";
    const tag = p.tagName.toLowerCase();
    const id = p.id ? "#" + p.id : "";
    const role = p.getAttribute("role");
    const r = role ? `[role=${role}]` : "";
    return `${tag}${id}${r}`;
  }

  function siblingSummaries(el, limit) {
    const p = el && el.parentElement;
    if (!p) return [];
    const out = [];
    for (const c of p.children) {
      if (c === el) continue;
      if (c.nodeType !== 1) continue;
      const tag = c.tagName.toLowerCase();
      const tid = c.id ? "#" + c.id : "";
      const txt = safeText(c, 40);
      out.push(`${tag}${tid}:${txt}`);
      if (out.length >= limit) break;
    }
    return out;
  }

  function indexInParent(el) {
    const p = el && el.parentElement;
    if (!p) return 0;
    return Array.prototype.indexOf.call(p.children, el);
  }

  const _SKIP_INTERACTIVE = new Set(["input", "button", "select", "textarea", "a", "option"]);
  const _HEADING_SEL = 'h1,h2,h3,h4,h5,h6,[role="heading"],header,nav,footer';
  const _CAPTIONED_ROLES = /^(textbox|searchbox|combobox|listbox|spinbutton|slider|checkbox|radio|switch)$/;
  function _isCaptionedControl(el) {
    try {
      const tag = el.tagName.toLowerCase();
      // A button drawn as an <input> (submit, reset, button, image) is named by its own value, like any button.
      if (tag === "input") return !/^(submit|reset|button|image)$/.test((el.getAttribute("type") || "").toLowerCase());
      if (tag === "select" || tag === "textarea") return true;
      if (el.isContentEditable) return true;
      return _CAPTIONED_ROLES.test((el.getAttribute("role") || "").toLowerCase());
    } catch (_) { return false; }
  }

  // True when the control's caption is tied to it by markup (<label for>, an enclosing <label>, aria-labelledby);
  // false when it was only guessed from a <label> or text near the box (captureAssociatedLabel rules 4-6).
  function labelIsExplicit(el) {
    try {
      // The runtime's own rule (page_scripts.js extractDescriptor). el.labels sees a label inside the box's own shadow
      // root, which document.querySelector does not (MD-15). An aria-labelledby that finds no words ties nothing.
      if (el.labels && el.labels.length) return true;
      const root = el.getRootNode();
      return (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean)
        .some(id => safeText((root.getElementById ? root : document).getElementById(id), 80));
    } catch (_) {}
    return false;
  }

  function captureAssociatedLabel(el) {
    // A menu entry, option or tab sits among siblings of its own kind, and a hidden file input sits among the
    // page's other controls: the nearest preceding text there is a DIFFERENT control's name ("New folder" for
    // "File upload", "Type" for the file input), never this one's caption.
    try {
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (/^(menuitem|menuitemradio|menuitemcheckbox|option|tab|treeitem)$/.test(role)
          || (el.tagName === "INPUT" && (el.type || "").toLowerCase() === "file")) {
        return "";
      }
    } catch (_) {}
    // 1. Standard: <label for="id">
    try {
      const lab = (el.id && el.getRootNode().querySelector(`label[for="${CSS.escape(el.id)}"]`)) || (el.labels && el.labels[0]);
      if (lab) return safeText(lab, 80);
    } catch (_) {}
    // 2. Element nested inside <label>
    const ancestor = el.closest("label");
    if (ancestor) return safeText(ancestor, 80);
    // 3. aria-labelledby reference
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      // A list of ids names the control by all of them, in order.
      const root = el.getRootNode();
      const refs = labelledBy.split(/\s+/).map(id => (root.getElementById ? root : document).getElementById(id)).filter(Boolean);
      const txt = refs.map(r => safeText(r, 80)).filter(Boolean).join(" ").slice(0, 80);
      if (txt) return txt;
    }
    // 4. <label> sibling in parent
    // Only a form control borrows a nearby <label>. A button, link, paragraph or table cell is named by its own text:
    // the nearest <label> is some field's ("Username" for a Search button, a map switcher for an article paragraph).
    const parent = el.parentElement;
    if (parent && _isCaptionedControl(el)) {
      const lab = Array.from(parent.querySelectorAll("label")).find(l => l !== el && !l.contains(el));
      if (lab) return safeText(lab, 80);
      // 5. <label> sibling in grandparent
      const gp = parent.parentElement;
      if (gp) {
        const gpLab = Array.from(gp.querySelectorAll("label")).find(l => !l.contains(el));
        if (gpLab) return safeText(gpLab, 80);
      }
    }
    // 6. Walk up 4 levels — find nearest preceding sibling with short visible text.
    // Handles apps (e.g. Pipedrive) that use <div>/<span> as visual labels instead of <label>.
    // Only a form control has a caption beside it. A link, a button or a card is named by its own text, and a
    // neighbouring paragraph is not its name ("Clicked Pull requests" for the first pull request in a list).
    if (!_isCaptionedControl(el)) return null;
    // Nearby text that repeats what the box holds is a readout of it (a number "pill" beside its box), not a caption,
    // and whatever lies further off belongs to another field: stop guessing (MD-16).
    const held = /^(input|textarea)$/i.test(el.tagName) && !/^(radio|checkbox)$/i.test(el.getAttribute("type") || "")
      ? String(el.value || "").replace(/\s+/g, " ").trim() : "";
    // A caption written as bare text right before the box ("to account # <select>") is not an element, so the walk
    // below never sees it. Not for a tick box or radio: its caption comes after it, and the text before it is the
    // previous option's ("<radio> Male <radio> Female").
    let prevNode = /^(radio|checkbox)$/i.test(el.getAttribute("type") || "") ? null : el.previousSibling;
    while (prevNode && prevNode.nodeType === 3 && !prevNode.textContent.trim()) prevNode = prevNode.previousSibling;
    if (prevNode && prevNode.nodeType === 3) {
      const txt = prevNode.textContent.replace(/\s+/g, " ").trim();
      if (held && txt === held) return null;
      if (txt.length >= 2 && txt.length <= 60) return txt;
    }
    // Earlier siblings first (a caption sits before its box). A caption drawn after the box is read in a second
    // pass over the box's own siblings only: any further and a paragraph below an unrelated field becomes its name.
    // A caption that did not exist yet is read again once the page settles (_lateLabel).
    for (const step of [-1, 1]) {
    let node = el;
    for (let depth = 0; depth < (step < 0 ? 8 : 1); depth++) {
      const container = node.parentElement;
      if (!container) break;
      const children = Array.from(container.children);
      const nodeIdx = children.indexOf(node);
      for (let i = nodeIdx + step; i >= 0 && i < children.length; i += step) {
        const sib = children[i];
        if (!sib || sib.contains(el)) continue;
        if (_SKIP_INTERACTIVE.has(sib.tagName.toLowerCase())) continue;
        // Text nobody can see is no caption: a <noscript> ("You need to enable JavaScript to run this app."), a
        // <script>, a hidden element. Their innerText is their raw text because they are not drawn.
        if (!sib.getClientRects().length) continue;
        // A sibling that itself CONTAINS a live control (a react-select-style wrapper <div>
        // around a hidden <input>, an ARIA combobox/listbox, a contenteditable) is that OTHER
        // field's own container, not a caption for this one -- its visible text is that other
        // field's currently selected/typed value, which changes independently of this element
        // and has nothing to do with what this element is. Concretely: a "City" input recorded
        // right after a "State" combobox picked up the state's rendered value ("Uttar Pradesh")
        // as its own label_text, because _SKIP_INTERACTIVE only caught a bare <input> sibling,
        // never a wrapper <div> around one (audit finding, mega-workflow investigation).
        if (sib.querySelector && sib.querySelector('input,select,textarea,[contenteditable],[role="combobox"],[role="listbox"]')) continue;
        // A page or section heading is a title, never one field's caption: on a flat form it is the only text
        // above the boxes, and a box recorded as "Clicked <the page title>" then became an invented input named
        // after the page.
        if (_HEADING_SEL && sib.matches && (sib.matches(_HEADING_SEL) || (sib.querySelector && sib.querySelector(_HEADING_SEL)))) continue;
        const txt = safeText(sib, 80);
        // A sibling whose entire text is a month+year string ("August 2026") is never a real
        // field label — it's a live "current value" readout (a calendar widget's own header is
        // the common case, e.g. react-datepicker's month/year <select> dropdowns sit right next
        // to one), and it re-renders as the user interacts, so a captured label like
        // "august_2026" would even change mid-interaction. Skip it and keep walking.
        if (txt && _MONTH_YEAR_EXACT_RE.test(txt.trim())) continue;
        if (held && txt.trim() === held) return null;
        if (txt && txt.length >= 2 && txt.length <= 60) return txt;
      }
      // A field's caption is inside its own form: above it is the page's banner (ParaBank's tagline
      // "Experience the difference" named an account dropdown).
      if (container.tagName === "FORM") break;
      node = container;
    }
    }
    // Last resort: the text the control says describes it. Weaker than a caption (it is often help text), so
    // it is only used when nothing above named the control.
    const describedBy = el.getAttribute("aria-describedby");
    if (describedBy) {
      const refs = describedBy.split(/\s+/).map(id => document.getElementById(id)).filter(Boolean);
      const txt = refs.map(r => safeText(r, 80)).filter(Boolean).join(" ").slice(0, 80);
      if (txt && txt.length >= 2 && txt.length <= 60) return txt;
    }
    return null;
  }

  // An anchor that sits in an alert/status region, or is itself a fixed-position element that is
  // not a landmark or a dialog (a cookie bar, a toast), will be gone or elsewhere at replay. Judged
  // here by structure so the compiler does not have to guess from the label's words. Fixed
  // landmarks (a pinned header/nav) and dialogs stay usable anchors.
  function _isTransientOverlay(c) {
    try {
      if (c.closest("[role=alert],[role=status],[role=alertdialog]")) return true;
      const landmark = "main,nav,header,footer,[role=main],[role=navigation],[role=dialog],[aria-modal=true]";
      return getComputedStyle(c).position === "fixed" && !c.matches(landmark);
    } catch (_e) {
      return false;
    }
  }

  function pickAnchors(el) {
    const anchors = [];
    const rect = el.getBoundingClientRect();
    const candidates = Array.from(
      document.querySelectorAll(
        "main,nav,header,footer,[role=main],[role=navigation],[role=dialog],[aria-modal=true],h1,h2,h3,[data-testid],[data-section-title]"
      )
    ).slice(0, anchorCandMax);
    for (const c of candidates) {
      if (!c || c === el) continue;
      const r = c.getBoundingClientRect();
      let relation = "inside";
      if (c.contains && c.contains(el)) {
        relation = "inside";
      } else if (rect.top >= r.bottom) {
        relation = "above";
      } else if (rect.bottom <= r.top) {
        relation = "below";
      } else {
        relation = "inside";
      }
      const label = (
        c.getAttribute("aria-label") ||
        safeText(c, 60) ||
        c.tagName.toLowerCase()
      ).slice(0, 120);
      const anchor = { element: label, relation };
      if (_isTransientOverlay(c)) anchor.ephemeral = true;
      anchors.push(anchor);
      if (anchors.length >= 4) break;
    }
    if (!anchors.length && el.parentElement) {
      anchors.push({ element: parentSummary(el), relation: "inside" });
    }
    return anchors;
  }

  function normalizedText(el) {
    return safeText(el, 500).toLowerCase();
  }

  // Phase 2: capture full ancestor chain up to <body> for compile-time LLM context.
  // Returns array of {tag, id, classes, outer_html} from immediate parent up.
  function captureAncestors(el, maxDepth) {
    const max = maxDepth || 32;
    const out = [];
    let cur = el && el.parentElement;
    let depth = 0;
    // Detect if we're in a cross-origin frame by trying to access parent.location
    let isCrossOrigin = false;
    try {
      void window.parent.location.href;
    } catch (_e) {
      isCrossOrigin = true;
    }
    while (cur && cur.nodeType === 1 && depth < max) {
      const tag = (cur.tagName || "").toLowerCase();
      const id = cur.id || "";
      const classes = cur.classList ? Array.from(cur.classList).slice(0, 32) : [];
      // outer_html truncated to keep payload bounded; LLM compiler can request full blob if needed.
      let oh = "";
      let outerHtmlError = null;
      try {
        oh = (cur.outerHTML || "").slice(0, 2000);
      } catch (_e) {
        outerHtmlError = `cross_origin_iframe`;
      }
      const ancestor = { tag: tag, id: id, classes: classes, outer_html: oh };
      if (isCrossOrigin && depth === 0) {
        ancestor.cross_origin = true;
      }
      if (outerHtmlError) {
        ancestor.outer_html_error = outerHtmlError;
      }
      out.push(ancestor);
      if (tag === "body" || tag === "html") break;
      cur = cur.parentElement;
      depth++;
    }
    return out;
  }

  // Phase 2: extract visible text within a pixel radius of the element bbox.
  // Used by the LLM compiler to anchor selectors against nearby labels/headers.
  function captureSurroundingText(el, radiusPx) {
    const r = radiusPx || 200;
    const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (!rect) return "";
    const elemTop = rect.top - r;
    const elemBot = rect.bottom + r;
    const elemLeft = rect.left - r;
    const elemRight = rect.right + r;
    const elemCenterX = (rect.left + rect.right) / 2;
    const elemCenterY = (rect.top + rect.bottom) / 2;
    const maxDist = 500;
    // Walk text nodes in the document; cheap heuristic for "near" via getBoundingClientRect of parent.
    const out = [];
    const totalCharBudget = 1500;
    const maxNodes = 2000;
    let used = 0;
    let nodeCount = 0;
    try {
      const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, null);
      let node;
      while ((node = walker.nextNode()) && used < totalCharBudget && nodeCount < maxNodes) {
        nodeCount++;
        const text = (node.nodeValue || "").trim();
        if (text.length < 2) continue;
        const parent = node.parentElement;
        if (!parent) continue;
        if (parent === el || el.contains(parent)) continue;
        let pr;
        try { pr = parent.getBoundingClientRect(); } catch (_e) { continue; }
        if (!pr || (pr.width === 0 && pr.height === 0)) continue;
        if (pr.bottom < elemTop || pr.top > elemBot) continue;
        if (pr.right < elemLeft || pr.left > elemRight) continue;
        const prCenterX = (pr.left + pr.right) / 2;
        const prCenterY = (pr.top + pr.bottom) / 2;
        const dist = Math.sqrt(Math.pow(prCenterX - elemCenterX, 2) + Math.pow(prCenterY - elemCenterY, 2));
        if (dist > maxDist) continue;
        const chunk = text.slice(0, Math.min(200, totalCharBudget - used));
        out.push(chunk);
        used += chunk.length + 1;
      }
    } catch (_e) {}
    return out.join(" | ").slice(0, totalCharBudget);
  }

  // Phase 2: stable hash of the document's interactive surface for dedup-by-state.
  // Cheap djb2 over interactiveSignature() — the Python session computes the full sha256
  // from the captured outerHTML.
  function _domSignatureHash(sig) {
    let h = 5381;
    for (let i = 0; i < sig.length; i++) {
      h = ((h << 5) + h + sig.charCodeAt(i)) | 0;
    }
    return ("00000000" + (h >>> 0).toString(16)).slice(-8);
  }

  function intentHint(tag, type, role, _text) {
    const t = (type || "").toLowerCase();
    const r = (role || "").toLowerCase();
    if (t === "submit") return "commit_form";
    if (t === "search") return "search_query";
    if (r === "link" || tag === "a") return "navigate";
    if (tag === "button" || r === "button") return "activate_control";
    if (tag === "input" || tag === "textarea" || r === "textbox" || r === "searchbox") return "provide_input";
    if (tag === "select") return "choose_option";
    if (r === "combobox") return "choose_option";
    return "interact";
  }

  // DOM diff: lightweight snapshot of interactive element signatures for post-action comparison.
  // `root` scopes the query (defaults to the whole document) — used by conditional-state
  // detection below to fingerprint just the descendants of one container.
  const INTERACTIVE_SEL = 'button,a[href],input:not([type="hidden"]),select,textarea,[role="button"],[role="link"],[data-testid],[data-test-id]';

  // What the page SAYS, as opposed to what it lets you press: headings, alerts, status lines, paragraphs and cells
  // that a person can see, one per line. A result ("Thank you for your order!", "Transfer Complete!") is words like
  // these, never a control's label, so it is read separately from interactiveSignature (the W4 result evidence).
  const RESULT_SEL = 'h1,h2,h3,h4,h5,h6,[role="heading"],[role="alert"],[role="status"],[aria-live],p,td,li,dd,span.message,div.message';
  function resultSignature() {
    const lines = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(RESULT_SEL)) {
      if (lines.length >= 150) break;
      if (typeof el.checkVisibility === "function" && !el.checkVisibility()) continue;
      // A container whose text is just its children's would repeat them: take the leaf-most element only.
      if (el.querySelector && el.querySelector(RESULT_SEL)) continue;
      // A control's own label is not a result.
      if (el.closest && el.closest("button,a[href],[role=button],[role=link],[role=menuitem],[role=tab],[role=option],select,option,label")) continue;
      const txt = (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 120);
      if (txt.length < 3 || seen.has(txt)) continue;
      seen.add(txt);
      lines.push(txt);
    }
    return lines.join("\n");
  }

  function interactiveSignature(root) {
    const scope = root || document;
    // Only what a person can see, on one line each. A hidden element's innerText is its raw text with no breaks
    // ("T-shirt (Redirected from Tshirt)Style of …"), so a search box's suggestions closing read as new words that
    // appeared, and a visible one's line breaks split it into several "elements" (WF-4 Leg C).
    const els = [];
    for (const el of scope.querySelectorAll(INTERACTIVE_SEL)) {
      if (typeof el.checkVisibility !== "function" || el.checkVisibility()) els.push(el);
      if (els.length >= 120) break;
    }
    return els.map(el => {
      // A div that is a button or link is written as one: it appears whether or not a click worked, so the compiler
      // must not take it for a result (state_validation.py::merge_dom_diff_evidence).
      const role = el.getAttribute("role");
      const tag = role === "button" ? "button" : role === "link" ? "a" : el.tagName.toLowerCase();
      const tid = el.getAttribute("data-testid") || el.getAttribute("data-test-id") || "";
      const al  = el.getAttribute("aria-label") || "";
      const txt = (el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 60);
      return `${tag}|${tid}|${al}|${txt}`;
    }).join("\n");
  }

  // Dedup-signature helper: interactiveSignature() truncates at 120 elements, so a portal-mounted
  // dialog appended past that cap (React portals mount as new children at the end of <body>) can
  // add or replace elements without the sliced text changing at all. The session-level snapshot
  // dedup (session.py's _capture_dom_snapshot_sync) then skips capturing a fresh DOM/a11y snapshot
  // for an event that actually happened inside a brand-new dialog. Folding in the *unsliced*
  // element count plus document.body's direct child count catches that case without changing
  // interactiveSignature()'s own return value — which is also line-diffed by _computeDomDiff for
  // dom_diff reporting, so it must stay stable.
  function _dedupSigExtra() {
    let total = 0;
    try { total = document.querySelectorAll(INTERACTIVE_SEL).length; } catch (_e) {}
    let bodyChildren = 0;
    try { bodyChildren = document.body ? document.body.childElementCount : 0; } catch (_e) {}
    return `${total}|${bodyChildren}`;
  }

  // --- Custom date-picker detection --------------------------------------------------------
  // Native <input type=date|datetime-local|time|month|week> already compiles correctly via the
  // "change" listener's date_pick path below (bridge.js's onDoc("change", ...)); this section
  // only tags *clicks* landing inside a custom calendar grid (MUI, react-datepicker, flatpickr,
  // Ant Design, jQuery UI, ...) so the compiler can later collapse the open→nav→day-cell click
  // run it would otherwise record into one parameterized date_pick step. Every heuristic below
  // fails closed to `null` — meaning "record this exactly like any other click", today's
  // behavior — so a widget shape this doesn't recognize is never worse off than before.
  const CALENDAR_ROOT_SELECTORS = [
    ".flatpickr-calendar", ".react-datepicker", "[class*='MuiDateCalendar']",
    "[class*='MuiPickersCalendar']", "[class*='MuiPickersDay']", ".ui-datepicker",
    "[class*='datepicker']", "[class*='DatePicker']", "[data-testid*='calendar']",
    "[class*='calendar']",
  ];
  const _MONTH_YEAR_RE = /[A-Za-z]{3,9}\.?\s+\d{4}|\d{4}\s+[A-Za-z]{3,9}/;
  // Anchored variant for captureAssociatedLabel's guard below: that check needs "this sibling's
  // ENTIRE text is a month+year readout" (skip it), not "contains one somewhere" (a legitimate
  // label like "Enter the August 2026 report ID" must not be discarded).
  const _MONTH_YEAR_EXACT_RE = /^[A-Za-z]{3,9}\.?\s+\d{4}$|^\d{4}\s+[A-Za-z]{3,9}$/;
  const _NAV_PREV_RE = /prev|previous|«|‹/i;
  const _NAV_NEXT_RE = /next|»|›/i;
  const _TIME_OPTION_RE = /^\d{1,2}:\d{2}(\s?[AaPp][Mm])?$/;

  // A month grid recognised by what it IS, not by what the library called it: a small subtree whose
  // leaves include every day number 1..28+ and which carries a "March 2007"-style header. Only asked
  // when the click started on a day-number-looking element (see findCalendarRoot), so ordinary clicks
  // never pay for the scan. A grid that fails this and the checks below stays "record it like any
  // other click", so an unrecognised widget is never worse off than before.
  const _MONTH_GRID_DAY_RE = /^\d{1,2}$/;
  function _looksLikeMonthGrid(node) {
    let all = [];
    try { all = node.querySelectorAll("*"); } catch (_e) { return false; }
    if (all.length < 28 || all.length > 800) return false; // a month grid is small; a page is not
    const days = new Set();
    for (const n of all) {
      if (n.children && n.children.length > 0) continue;
      const t = safeText(n, 4).trim();
      if (!_MONTH_GRID_DAY_RE.test(t)) continue;
      const d = parseInt(t, 10);
      if (d >= 1 && d <= 31) days.add(d);
    }
    return days.size >= 28 && !!_findCalendarHeader(node);
  }

  function _isCalendarGridNode(node, dayLike) {
    if (!node || node.nodeType !== 1 || !node.getAttribute) return false;
    const role = node.getAttribute("role") || "";
    if (role === "grid" || role === "application") {
      let cellCount = 0;
      try { cellCount = node.querySelectorAll('[role="gridcell"],td,[class*="day"]').length; } catch (_e) {}
      if (cellCount >= 20) return true;
    }
    for (const sel of CALENDAR_ROOT_SELECTORS) {
      try { if (node.matches(sel)) return true; } catch (_e) {}
    }
    return !!dayLike && _looksLikeMonthGrid(node);
  }

  function _findNavButton(root, dir) {
    const re = dir === "prev" ? _NAV_PREV_RE : _NAV_NEXT_RE;
    let candidates = [];
    try { candidates = Array.from(root.querySelectorAll('button,[role="button"],a,[aria-label],[title]')); } catch (_e) {}
    for (const c of candidates) {
      const label = (c.getAttribute("aria-label") || c.getAttribute("title") || safeText(c, 30) || "").trim();
      if (label && re.test(label)) return c;
    }
    return null;
  }

  /** Widget wrapper (header + nav + day grid). Widens past a bare role="grid" table that has no
   * nav buttons of its own to the nearest ancestor that does — jQuery UI-style widgets nest the
   * day-cell table one level below the real prev/next chrome. */
  function findCalendarRoot(el) {
    const dayLike = _MONTH_GRID_DAY_RE.test(safeText(el, 4).trim());
    let cur = el;
    for (let depth = 0; depth < 6 && cur && cur.nodeType === 1; depth++) {
      if (_isCalendarGridNode(cur, dayLike)) {
        // Take the OUTERMOST calendar node, not the first one matched. CALENDAR_ROOT_SELECTORS
        // matches on class substrings ("[class*='datepicker']"), and every descendant of a
        // widget repeats the library prefix in its own class — react-datepicker's day cell is
        // `react-datepicker__day`, which matches that selector itself. Stopping at the first hit
        // therefore returned the CELL as the "grid", so date_context.grid and .cell were the same
        // date-specific selector: the runtime scoped its day search INSIDE the recorded cell (a
        // cell has no day-number descendant, only its own text) and could never find any day but
        // the one recorded. Widening also picks up the header, prev/next and year/month selects,
        // which all live above the cell and were coming back empty.
        let root = cur;
        let up = cur.parentElement;
        // Poppers wrap the widget in several plain divs (react-datepicker: popper, tab loops), so a fixed
        // few levels reached a different outer node from the arrow than from a day, and one date pick
        // became two grids. Walk high enough to settle on the same outermost node from anywhere inside.
        const fieldCount = (n) => { try { return n.querySelectorAll("input,textarea").length; } catch (_e) { return 0; } };
        for (let w = 0; w < 15 && up && up.nodeType === 1; w++) {
          // Structure alone never widens a root: the smallest subtree that looks like a month grid is the
          // widget, and any bigger one would swallow the date field the widget belongs to.
          if (fieldCount(up) > fieldCount(root)) break;
          // A wrapper with no size of its own (a popper placed absolutely around the widget) is not something a
          // person or the runtime can see; as the grid it never becomes visible and the replay times out.
          if (_isCalendarGridNode(up, false)) {
            const box = up.getBoundingClientRect();
            if (box.width > 0 && box.height > 0) root = up;
          }
          up = up.parentElement;
        }
        // A wrapper holding the nav chrome may sit just outside the matched widget.
        if (!_findNavButton(root, "next") && !_findNavButton(root, "prev")) {
          let widen = root.parentElement;
          for (let w = 0; w < 3 && widen; w++) {
            if (_findNavButton(widen, "next") || _findNavButton(widen, "prev")) { root = widen; break; }
            widen = widen.parentElement;
          }
        }
        return root;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function _findCalendarHeader(root) {
    // A class like "month" also matches the whole month container (and a header holding month/year
    // dropdowns, whose text lists every month). Skip anything with a <select> in it; of the rest the
    // shortest text that reads "Month YYYY" is the heading itself.
    let preferred = null;
    let preferredLen = Infinity;
    try {
      for (const c of root.querySelectorAll('[role="heading"],[class*="caption"],[class*="header"],[class*="month"],[class*="label"]')) {
        if (c.querySelector("select")) continue;
        const t = safeText(c, 60);
        if (_MONTH_YEAR_RE.test(t) && t.length < preferredLen) { preferred = c; preferredLen = t.length; }
      }
    } catch (_e) {}
    if (preferred) return preferred;
    let all = [];
    try { all = root.querySelectorAll("*"); } catch (_e) {}
    for (let i = 0; i < all.length && i < 200; i++) {
      const node = all[i];
      if (node.children && node.children.length > 0) continue; // leaf-ish nodes only
      const txt = safeText(node, 60);
      if (txt && _MONTH_YEAR_RE.test(txt)) return node;
    }
    return null;
  }

  // Calendar cells label themselves in prose with an ordinal day — react-datepicker writes
  // aria-label="Choose Thursday, March 15th, 2007". Date.parse rejects that outright (both the
  // leading words and the "15th" suffix), so every aria-labelled day cell parsed to null, no
  // iso_date reached DateContext, and compiler/date_picker.py had no day event to collapse a
  // year/month/day run around. The replayed run then changed year and month but never picked a
  // day, and the field kept whatever date it already had.
  function _isoDateCandidates(s) {
    const raw = String(s).trim();
    const out = [raw];
    // "March 15th, 2007" -> "March 15, 2007"
    const deOrdinal = raw.replace(/(\d{1,2})(st|nd|rd|th)\b/gi, "$1");
    if (deOrdinal !== raw) out.push(deOrdinal);
    // Pull a bare date out of a sentence, ISO first, then "Month D, YYYY" / "D Month YYYY".
    const patterns = [
      /\d{4}-\d{2}-\d{2}/,
      /[A-Za-z]{3,}\s+\d{1,2},?\s+\d{4}/,
      /\d{1,2}\s+[A-Za-z]{3,},?\s+\d{4}/,
    ];
    for (const re of patterns) {
      const m = deOrdinal.match(re);
      if (m) out.push(m[0]);
    }
    return out;
  }

  function _parseDateFromString(s) {
    if (!s) return null;
    for (const candidate of _isoDateCandidates(s)) {
      const t = Date.parse(candidate);
      if (isNaN(t)) continue;
      const d = new Date(t);
      if (d.getFullYear() < 1900 || d.getFullYear() > 2200) continue;
      // Local parts, never toISOString(): a date string with no time parses to LOCAL midnight,
      // which toISOString() then converts to UTC — on any positive-offset zone (IST, CET, …)
      // that lands on the PREVIOUS day, so every recorded date was silently off by one.
      return d.getFullYear()
        + "-" + String(d.getMonth() + 1).padStart(2, "0")
        + "-" + String(d.getDate()).padStart(2, "0");
    }
    return null;
  }

  // Attribute name is reported alongside the parsed date so the compiler can tell the runtime
  // how to re-query a DIFFERENT target date later (`[data-date="<new-iso>"]`) instead of reusing
  // this recording's literal cell selector, which is only ever valid for the day it was recorded
  // on. aria-label/title values are full sentences ("Choose Sunday, September 15th, 2026") that
  // can't be regenerated without knowing the site's exact phrasing/locale, so those report attr
  // "" — the runtime falls back to locating the day by its number text instead (see
  // runtime/app/page/date_picker.js), which works regardless of aria phrasing or locale.
  const _CELL_DATE_ATTRS = ["data-date", "data-iso", "datetime", "data-day", "data-value"];

  function _cellIsoDate(cell) {
    if (!cell || !cell.getAttribute) return null;
    for (const attr of _CELL_DATE_ATTRS) {
      const iso = _parseDateFromString(cell.getAttribute(attr));
      if (iso) return { iso, attr };
    }
    for (const attr of ["aria-label", "title"]) {
      const iso = _parseDateFromString(cell.getAttribute(attr));
      if (iso) return { iso, attr: "" };
    }
    return null;
  }

  // Last-resort fallback for widgets whose day cell carries NEITHER a machine attribute NOR an
  // aria-label/title — jQuery UI's stock day cell is exactly this (`<a>15</a>` inside a
  // `<td data-month data-year>`, nothing else). Without this, such a click never gets a
  // date_context at all, so collapse_date_picker_runs (date_picker.py) never finds a "day" event
  // to collapse the run around and the whole open/nav/pick sequence compiles as ordinary,
  // unparameterized clicks. Returns { iso, attr: "" } — same shape as the aria-label fallback
  // above, so every downstream consumer (grid_only strategy, runtime's dayNumberSelector) already
  // handles it with no further changes.
  const _DAY_NUMBER_RE = /^\d{1,2}$/;
  const _OVERFLOW_CELL_RE = /disabled|outside|other-month|prev-month|next-month|adjacent/i;

  function _isOverflowOrDisabledCell(cell) {
    if (!cell) return false;
    if (cell.getAttribute && (cell.getAttribute("aria-disabled") === "true" || cell.getAttribute("aria-hidden") === "true")) {
      return true;
    }
    if (_OVERFLOW_CELL_RE.test(String(cell.className || ""))) return true;
    const parent = cell.parentElement;
    return !!(parent && _OVERFLOW_CELL_RE.test(String(parent.className || "")));
  }

  // Prefers a nearby ancestor's data-month/data-year (jQuery UI's own `<td>`) over the header
  // text: exact, and still correct for a multi-month grid where the header doesn't describe
  // every visible cell. jQuery UI's data-month is 0-indexed; when the header text is available it
  // disambiguates against that convention instead of assuming it blindly.
  function _monthYearFromAncestorAttrs(cell, headerText) {
    const headerDate = headerText ? new Date(headerText.trim()) : null;
    const headerMonth = headerDate && !isNaN(headerDate.getTime()) ? headerDate.getMonth() + 1 : null;
    let cur = cell;
    for (let depth = 0; depth < 3 && cur && cur.nodeType === 1; depth++) {
      if (cur.getAttribute) {
        const monthAttr = cur.getAttribute("data-month");
        const yearAttr = cur.getAttribute("data-year");
        if (monthAttr !== null && yearAttr !== null) {
          const year = parseInt(yearAttr, 10);
          const oneIndexed = parseInt(monthAttr, 10);
          const zeroIndexed = oneIndexed + 1;
          const month = headerMonth === oneIndexed ? oneIndexed : zeroIndexed;
          if (!isNaN(year) && month >= 1 && month <= 12) return { year, month };
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function _cellIsoDateFromText(cell, headerText) {
    if (!cell || _isOverflowOrDisabledCell(cell)) return null;
    const text = safeText(cell, 10).trim();
    if (!_DAY_NUMBER_RE.test(text)) return null;
    const day = parseInt(text, 10);
    if (day < 1 || day > 31) return null;

    const my = _monthYearFromAncestorAttrs(cell, headerText);
    if (my) {
      return `${my.year}-${String(my.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    if (headerText) {
      const d = new Date(headerText.trim());
      if (!isNaN(d.getTime())) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
    }
    return null;
  }

  function _timeOptionText(el, root) {
    if (!root.contains(el)) return null;
    const txt = safeText(el, 20).trim();
    return _TIME_OPTION_RE.test(txt) ? txt : null;
  }

  function _selectorForElement(el) {
    if (!el) return "";
    const stable = buildStableSelector(el);
    // A name/label shared by a group (radios named "gender") points at all of them, not at this one.
    try {
      if (stable && el.getRootNode().querySelectorAll(stable).length === 1) return stable;
    } catch (_e) {}
    return buildCssPath(el);
  }

  /** The input/combobox this grid belongs to: an explicit aria-owns/aria-controls back-reference,
   * else whichever editable field last held focus before the grid appeared (tracked by the
   * focusin listener below). Returns null for inline always-visible calendars with no field. */
  function _findAnchoredField(root) {
    if (root.id) {
      try {
        const owner = document.querySelector(
          `[aria-owns="${CSS.escape(root.id)}"],[aria-controls="${CSS.escape(root.id)}"]`
        );
        if (owner) return owner;
      } catch (_e) {}
    }
    if (_lastFocusedEditableForDate && document.contains(_lastFocusedEditableForDate) && !root.contains(_lastFocusedEditableForDate)) {
      return _lastFocusedEditableForDate;
    }
    return null;
  }

  /** The popup's own copy of the date box (Google Flights): the one visible box with the same label in the dialog the
   * calendar is in. It shows a pick at once; the main box only when the dialog is confirmed.
   * Mirrored in runtime/app/page_scripts/boxes.js::popupCopyValue. */
  function _popupCopyOf(field, root) {
    const label = (n) => (n.getAttribute("aria-label") || n.getAttribute("placeholder") || n.getAttribute("name") || "").trim();
    const popup = root.closest('[role="dialog"]');
    if (!field || !popup || popup.contains(field) || !label(field)) return null;
    const same = Array.from(popup.querySelectorAll("input,textarea")).filter((n) => label(n) === label(field) && n.getClientRects().length);
    return same.length === 1 ? same[0] : null;
  }

  // Some calendar widgets (react-datepicker's showMonthDropdown/showYearDropdown mode — the
  // pattern its own docs recommend for far-back dates like a date of birth; MUI's and Ant
  // Design's year/decade pickers use the equivalent idiom) navigate month/year via native
  // <select> elements instead of click-through prev/next buttons. A native select's own class/
  // aria-label almost always says so directly.
  const _YEAR_SELECT_RE = /year/i;
  const _MONTH_SELECT_RE = /month/i;

  function _selectRoleFor(el) {
    if (!el || !el.tagName || el.tagName.toLowerCase() !== "select") return null;
    const haystack = [el.className || "", el.getAttribute("aria-label") || "", el.name || "", el.id || ""].join(" ");
    if (_YEAR_SELECT_RE.test(haystack)) return "year_select";
    if (_MONTH_SELECT_RE.test(haystack)) return "month_select";
    return null;
  }

  /** Only called for actionKind === "click" or "select" (see serializeTarget below) — costs
   * nothing on any other action type. Returns null unless `el` resolves cleanly to a day cell, a
   * prev/next nav button, a year/month <select>, or a time option inside a detected calendar
   * grid. */
  function buildDateContext(el) {
    const gridRoot = findCalendarRoot(el);
    if (!gridRoot) return null;

    const header = _findCalendarHeader(gridRoot);
    const prevBtn = _findNavButton(gridRoot, "prev");
    const nextBtn = _findNavButton(gridRoot, "next");
    const headerSelector = header ? _selectorForElement(header) : "";
    const headerText = header ? safeText(header, 60) : "";
    const gridSelector = _selectorForElement(gridRoot);

    // A year/month <select>'s own committed value is the one meaningful signal here — its class/
    // id-derived label_text ("August 2026", the picker's own live header text) is exactly the
    // captureAssociatedLabel garbage this whole feature exists to route around, so this must be
    // checked from the select tag/role itself, never from any nearby text.
    const selectRole = _selectRoleFor(el);
    if (selectRole) {
      const opt = el.selectedOptions && el.selectedOptions[0];
      const value = opt ? safeText(opt, 40) : String(el.value || "");
      return {
        role: selectRole,
        grid: gridSelector,
        header: headerSelector,
        header_text: headerText,
        select: _selectorForElement(el),
        value,
      };
    }

    if (prevBtn && el === prevBtn) {
      return { role: "nav", nav: "prev", grid: gridSelector, header: headerSelector, header_text: headerText };
    }
    if (nextBtn && el === nextBtn) {
      return { role: "nav", nav: "next", grid: gridSelector, header: headerSelector, header_text: headerText };
    }

    let cellDate = _cellIsoDate(el);
    // A day cell that shows more than the number ("20 ₹7,370") keeps its date on the cell around what was
    // pressed: climb to it, so the pick is a date and not a price (T-BUG-26).
    for (let up = el.parentElement, n = 0; !cellDate && up && up !== gridRoot && n < 3; up = up.parentElement, n++) {
      if (up.matches && up.matches('[role="gridcell"],td,[data-iso],[data-date]')) {
        const found = _cellIsoDate(up);
        if (found) { cellDate = found; el = up; }
      }
    }
    if (!cellDate) {
      const iso = _cellIsoDateFromText(el, headerText);
      if (iso) cellDate = { iso, attr: "" };
    }
    if (cellDate) {
      const field = _findAnchoredField(gridRoot);
      const ctx = {
        role: "day",
        iso_date: cellDate.iso,
        cell_attr: cellDate.attr,
        grid: gridSelector,
        header: headerSelector,
        header_text: headerText,
        prev: prevBtn ? _selectorForElement(prevBtn) : "",
        next: nextBtn ? _selectorForElement(nextBtn) : "",
        cell: _selectorForElement(el),
        field: field ? _selectorForElement(field) : "",
        field_ref: field ? elementRef(field) : "",
        field_display_value: field ? readEditableValue(field) : "",
      };
      // The field element itself, kept (non-enumerable, so never serialized) to read what the
      // pick left in it once the click settles: pickers close their grid on pick, so the field
      // cannot be found again from the grid later. See finalizeStateWithAfter.
      // Year/month dropdowns driving this grid: without them the runtime can only click arrows.
      try {
        for (const sel of gridRoot.querySelectorAll("select")) {
          const r = _selectRoleFor(sel);
          if (r && !ctx[r]) ctx[r] = _selectorForElement(sel);
        }
      } catch (_e) {}
      if (field) Object.defineProperty(ctx, "__fieldEl", { value: field, enumerable: false });
      const copy = _popupCopyOf(field, gridRoot);
      if (copy) Object.defineProperty(ctx, "__copy", { value: { el: copy, before: readEditableValue(copy) }, enumerable: false });
      return ctx;
    }

    const timeText = _timeOptionText(el, gridRoot);
    if (timeText) {
      return { role: "time", time: timeText, grid: gridSelector };
    }

    return null;
  }

  // Multiple-choice controls (radio/checkbox groups, native <select>, ARIA radiogroup/listbox
  // widgets): a recorded MCQ only captures the one option clicked, so the compiler has nothing to
  // build an enum input from and the runtime has nothing to match a caller's answer against — see
  // CLAUDE.md's date-picker plan for the sibling feature this mirrors. Observed only, same
  // try/catch discipline as buildDateContext: the recorder never probes for these, it just
  // describes what it saw. Requires >= 2 members for radio/checkbox groups so a lone standalone
  // checkbox ("I agree") stays an ordinary set_checkbox, never a one-option "choice".
  const _CHOICE_GROUP_MIN = 2;
  // shortcut: a longer list keeps its first 500 choices and the chosen ones, so it offers no others; raise or leave the
  // list open-ended when a real app needs more.
  const _CHOICE_OPTIONS_MAX = 500;
  // An option's words are kept whole: a cut label never equals the option's text on the page (EZ-36).
  const _CHOICE_LABEL_MAX = 400;

  // The choice picked is kept wherever it sits in the list (MD-03).
  function _choices(all, chosen) {
    const list = Array.from(all);
    return list.slice(0, _CHOICE_OPTIONS_MAX).concat(list.slice(_CHOICE_OPTIONS_MAX).filter(chosen));
  }

  function _choiceOptionLabel(el) {
    return captureAssociatedLabel(el) || safeText(el, _CHOICE_LABEL_MAX) || String(el.value || "");
  }

  /** Selector for the control that OPENS a popup listbox, or "" when the group is always visible.
   *
   * A custom dropdown's options exist in the DOM only while its menu is open, and the click that
   * opens it lands on a role-less, id-less <div> that resolveMeaningfulTarget correctly discards
   * as noise — so nothing in the recording ever reopens the menu, and the option step can never
   * be replayed. Capturing the opener alongside the options is what makes the selection
   * reproducible without recording every intermediate click.
   *
   * Preference order is the ARIA contract first (`[role=combobox][aria-controls=<listbox id>]`,
   * which any compliant widget exposes), then the nearest ancestor carrying a stable id — the
   * container that survives the menu closing (react-select's `#state`, e.g.).
   */
  function _choiceOpenerSelector(group) {
    if (!group) return "";
    try {
      const id = group.id;
      if (id) {
        const owner = document.querySelector(
          `[role="combobox"][aria-controls="${id}"],[role="combobox"][aria-owns="${id}"],` +
          `[aria-haspopup="listbox"][aria-controls="${id}"]`
        );
        // The owner must survive the menu closing to be usable at replay; an owner rendered
        // inside the popup itself is no more reachable than the options were.
        if (owner && !group.contains(owner)) return _selectorForElement(owner);
      }
      for (let n = group.parentElement; n && n !== document.body; n = n.parentElement) {
        if (n.id) return _selectorForElement(n);
      }
    } catch (_e) {}
    return "";
  }

  function _fieldsetLegendLabel(el) {
    const fs = el.closest("fieldset");
    if (!fs) return null;
    const legend = fs.querySelector("legend");
    return legend ? safeText(legend, 120) : null;
  }

  function _ariaGroupLabel(root) {
    const aria = root.getAttribute("aria-label");
    if (aria) return aria;
    const labelledBy = root.getAttribute("aria-labelledby");
    if (labelledBy) {
      const ref = document.getElementById(labelledBy);
      if (ref) return safeText(ref, 120);
    }
    return null;
  }

  // The visible caption of the box that opens this listbox (its combobox), or "" when none.
  function _openerLabel(group) {
    try {
      const owner = group.id && document.querySelector(`[role="combobox"][aria-controls="${CSS.escape(group.id)}"]`);
      return owner ? captureAssociatedLabel(owner) || "" : "";
    } catch (_e) {
      return "";
    }
  }

  function _nativeGroupMembers(el, type) {
    const name = el.getAttribute("name");
    if (!name) return [el];
    const form = el.form || document;
    let members;
    try {
      members = Array.from(form.querySelectorAll(`input[type="${type}"][name="${cssEscapeIdent(name)}"]`));
    } catch (_e) {
      members = [el];
    }
    return members.length ? members : [el];
  }

  function buildChoiceContext(el) {
    if (!el || el.nodeType !== 1) return null;
    const tag = el.tagName.toLowerCase();
    const type = inputTypeOf(el);
    const role = nodeRole(el);

    if (tag === "select") {
      const options = _choices(el.options || [], (opt) => opt.selected).map((opt) => ({
        value: String(opt.value),
        label: safeText(opt, _CHOICE_LABEL_MAX) || String(opt.value),
        selector: "",
        checked: !!opt.selected,
      }));
      if (!options.length) return null;
      return {
        kind: "select",
        multi: !!el.multiple,
        group_key: el.getAttribute("name") || el.id || "",
        group_label: captureAssociatedLabel(el) || "",
        group_selector: "",
        options,
      };
    }

    if (tag === "input" && (type === "radio" || type === "checkbox")) {
      const members = _nativeGroupMembers(el, type);
      // A single radio with no siblings is meaningless (nothing to choose between), and a lone
      // checkbox ("I agree") is an ordinary boolean, not a pick-among-options control -- both
      // stay a plain set_radio/set_checkbox step. Applies to both kinds; a radio with only one
      // member is exactly as pointless as a checkbox group of one.
      if (members.length < _CHOICE_GROUP_MIN) return null;
      const groupLabel = _fieldsetLegendLabel(el) || "";
      const fs = el.closest("fieldset");
      return {
        kind: type,
        multi: type === "checkbox",
        group_key: el.getAttribute("name") || "",
        group_label: groupLabel,
        group_selector: fs ? _selectorForElement(fs) : "",
        options: _choices(members, (m) => m.checked || m === el).map((m) => ({
          value: String(m.value),
          label: _choiceOptionLabel(m),
          selector: _selectorForElement(m),
          checked: !!m.checked,
        })),
      };
    }

    if (role === "radio" || role === "option") {
      const groupSelector = el.closest('[role="radiogroup"],[role="listbox"]');
      if (!groupSelector) return null;
      const kind = nodeRole(groupSelector) === "listbox" ? "aria_listbox" : "aria_radio";
      const memberRole = kind === "aria_listbox" ? "option" : "radio";
      const members = Array.from(groupSelector.querySelectorAll(`[role="${memberRole}"]`));
      if (members.length < _CHOICE_GROUP_MIN) return null;
      return {
        kind,
        multi: false,
        group_key: groupSelector.id || "",
        // A listbox with no name of its own (react-select's is its generated id) is named by the control that opens it (EZ-46).
        group_label: _ariaGroupLabel(groupSelector) || _openerLabel(groupSelector),
        group_selector: _selectorForElement(groupSelector),
        opener_selector: _choiceOpenerSelector(groupSelector),
        options: _choices(members, (m) => m === el || m.contains(el)).map((m) => ({
          value: m.getAttribute("data-value") || safeText(m, _CHOICE_LABEL_MAX) || "",
          label: safeText(m, _CHOICE_LABEL_MAX) || m.getAttribute("aria-label") || "",
          selector: _selectorForElement(m),
          checked: m.getAttribute("aria-checked") === "true" || m.getAttribute("aria-selected") === "true",
        })),
      };
    }

    return null;
  }

  function serializeTarget(el, actionKind, value) {
    const tag = (el.tagName && el.tagName.toLowerCase()) || "unknown";
    const id = el.id || null;
    const classes = el.classList ? Array.from(el.classList) : [];
    let innerText = safeText(el, 2000);
    const role = el.getAttribute("role") || implicitAriaRole(el);
    let aria = el.getAttribute("aria-label");
    const name = el.getAttribute("name");
    const shadowPath = shadowHostChain(el);
    // Shadow-DOM component wrappers (e.g. <sl-button>Primary</sl-button>) project their visible
    // label into the shadow-internal element via a <slot> — the internal element itself (what
    // composedPath()[0] hands us) has no innerText/aria-label of its own. Without this fallback
    // every such element records with an empty name, so the compiler's only signal left is a
    // generic shadow-internal CSS class shared by every sibling of that variant — see FIX.md.
    if (!innerText && !aria && shadowPath.length) {
      const host = el.getRootNode().host;
      // textContent, not innerText: the host's light-DOM label text only renders (and so only
      // shows up in innerText) when the shadow template actually wires up a <slot> for it — a
      // misconfigured or slot-less wrapper would otherwise still report no label despite one
      // being right there in the markup. textContent reads the light DOM directly regardless.
      innerText = String(host.textContent || "").replace(/\s+/g, " ").trim().slice(0, 2000);
      aria = host.getAttribute("aria-label");
    }
    const inputType = el.getAttribute("type") || (isEditableNode(el) && tag !== "select" ? "text" : null);
    const rect = el.getBoundingClientRect();
    const scrollX = window.scrollX || window.pageXOffset || 0;
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const viewport = `${Math.round(window.innerWidth)}x${Math.round(window.innerHeight)}`;
    const scroll_position = `${Math.round(scrollX)},${Math.round(scrollY)}`;
    // Viewport-relative box so Python can crop the viewport screenshot deterministically.
    const bbox = {
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      w: Math.max(0, Math.round(rect.width)),
      h: Math.max(0, Math.round(rect.height)),
    };
    const semantic = {
      normalized_text: normalizedText(el),
      role: role || tag,
      input_type: inputType,
      intent_hint: intentHint(tag, inputType, role, innerText.toLowerCase()),
    };
    const selectors = {
      css: buildCssPath(el),
      xpath: buildXPath(el),
      text_based: buildTextSelector(el),
      aria: buildAriaSelector(el),
    };
    const context = {
      parent: parentSummary(el),
      siblings: siblingSummaries(el, siblingsMax),
      index_in_parent: indexInParent(el),
      form_context: nearestForm(el),
    };
    const anchors = pickAnchors(el);
    const page = { url: location.href, title: document.title || "" };
    const before = pageFingerprint();
    // Conditional-state observation (recording-next-steps.md Priority 2): does this action's
    // target sit inside an optional interstitial (dialog / cookie-consent banner)? Observed only
    // — the recorder never probes for these, it just flags what it saw. Human-gated in Studio:
    // this never changes compiled behavior on its own (see build.py), only surfaces a suggestion.
    let branchHint = null;
    try { branchHint = buildBranchHint(el); } catch (_e) {}
    let dialogContext = null;
    try { dialogContext = buildDialogContext(el); } catch (_e) {}
    let dialogPickers = null;
    try { dialogPickers = buildDialogPickers(el); } catch (_e) {}
    // Custom date-picker detection (only meaningful on click/select — see buildDateContext).
    let dateContext = null;
    if (actionKind === "click" || actionKind === "select") {
      try { dateContext = buildDateContext(el); } catch (_e) {}
    }
    // Multiple-choice control detection (only meaningful on the actions that can land on one —
    // see buildChoiceContext). A dateContext hit takes priority: a year/month <select> inside a
    // calendar grid is date-picker navigation, not an independent MCQ input.
    let choiceContext = null;
    if (!dateContext && _VALUE_SET_ACTIONS.indexOf(actionKind) >= 0) {
      try { choiceContext = buildChoiceContext(el); } catch (_e) {}
    }
    // Phase 2 signals (compile-time LLM input). Failures fall back to empty defaults.
    let ancestorsChain = [];
    let surroundingText = "";
    let domSigShort = "";
    try { ancestorsChain = captureAncestors(el, 24); } catch (_e) {}
    try { surroundingText = captureSurroundingText(el, 200); } catch (_e) {}
    try { domSigShort = _domSignatureHash(interactiveSignature() + "|" + _dedupSigExtra()); } catch (_e) {}
    return {
      // "script" = fired by page code, not the person; absent = human (or not in an event).
      ...(_evTrusted === false ? { origin: "script" } : {}),
      action: {
        action: actionKind,
        timestamp: new Date().toISOString(),
        value: value == null ? null : String(value),
      },
      target: {
        tag,
        id,
        classes,
        inner_text: innerText,
        role,
        aria_label: aria,
        name,
        placeholder: el.getAttribute("placeholder") || null,
        label_text: captureAssociatedLabel(el),
        label_nearby: !labelIsExplicit(el),
        // Real accessible-name sources for non-form elements. An <img>'s name is its alt;
        // without it the compiler had nothing but captureAssociatedLabel's last-resort
        // "nearest surrounding text" walk, which names an avatar after the paragraph above it.
        alt: el.getAttribute("alt") || null,
        title: el.getAttribute("title") || null,
        // A button drawn as <input type=submit value="Transfer"> has no inner text: its caption is its value.
        value_label: tag === "input" && /^(submit|button|reset)$/i.test(el.getAttribute("type") || "")
          ? (el.getAttribute("value") || null) : null,
        attributes: collectIdentityAttrs(el),
      },
      selectors,
      context,
      semantic,
      anchors,
      shadow_path: shadowPath,
      section_heading: sectionHeading(el),
      column_header: columnHeader(el),
      form_method: formMethod(el),
      link_get: linkGet(el),
      opens_popup: opensPopup(el),
      doc_id: DOC_ID,
      visual_placeholder: {
        bbox,
        viewport,
        scroll_position,
      },
      page,
      optionality: branchHint ? "stochastic" : null,
      branch_hint: branchHint,
      date_context: dateContext,
      choice_context: choiceContext,
      dialog_context: dialogContext,
      popup_seen: (function () { try { return popupWords(el); } catch (_e) { return null; } })(),
      // A box the page itself marks for a one-time code or a card. Read by a hand-over
      // (handover_recorder.js) and to know a sign-in's code page (before_task.py).
      ...(/\b(one-time-code|cc-[a-z-]+)\b/i.test(el.getAttribute("autocomplete") || "") ? { private_box: true } : {}),
      dialog_pickers: dialogPickers,
      // EZ-87: which dialog box (the same node, same token) this action was made in, however deep.
      dialog_ref: _dialogOf(el) ? elementRef(_dialogOf(el)) : null,
      // Evidence for post-condition classification at finalize (finalizeStateWithAfter) — never
      // serialized: state_probe (including the raw `el` ref) is deleted before report().
      state_probe: {
        before,
        dom_before: interactiveSignature(),
        result_before: (function () { try { return resultSignature(); } catch (_e) { return ""; } })(),
        el,
        dialog_before: !!_queryOpenDialog(),
        expanded_before: el.getAttribute ? el.getAttribute("aria-expanded") : null,
        surfaces_before: _surfaceTexts(),
      },
      // Phase 2: compile-time signals for LLM selector generation.
      ancestors: ancestorsChain,
      surrounding_text: surroundingText,
      dom_signature_short: domSigShort,
      element_ref: elementRef(el),
      stands_in_for: standsInFor(el),
    };
  }

  // The text box a person clicked can be swapped for a new one right after the click (Wikipedia's search box is
  // replaced by a combobox and the focus moves into it), and everything they type then lands in the new box. When the
  // box acted on now is a focused text box, and the text box clicked last is gone from the page, the new one stands in
  // for it: the compiler then knows the click and the typing are one box, met first in its old shape.
  let _lastClicked = null;
  function standsInFor(el) {
    const c = _lastClicked;
    if (!c || c.el === el || c.el.isConnected || Date.now() - c.at > 30000) return null;
    return el === document.activeElement && isEditableNode(el) ? c.ref : null;
  }

  // Which DOM node a step acted on, as a token that stays the same however the page changes that node (a search box
  // that loses its id and turns into a combobox on focus is still the box the person clicked). Recording-time only:
  // the compiler uses it to tell "the same element" apart, never to find anything on a replay.
  const _elementRefs = new WeakMap();
  let _elementRefCount = 0;
  function elementRef(el) {
    if (!el || typeof el !== "object") return null;
    let ref = _elementRefs.get(el);
    if (!ref) {
      ref = `${_bridgeId}:${++_elementRefCount}`;
      _elementRefs.set(el, ref);
    }
    return ref;
  }

  // Every recorded step leaves the page the moment the person acts, stamped so Python can tell if one
  // never arrived: `bridge` names this document's bridge, `seq` counts its steps, `uid` names the step
  // so later facts about it (what the page did afterwards) can be sent as an amendment.
  const _bridgeId = Math.random().toString(36).slice(2, 10);
  let _seq = 0;
  let _openWatches = 0;
  let _cutAll = false;

  // A value typed into a password-like box can come back in an address (a form sent by GET: "done.html?pw=…"). The
  // recorder is told its hash, never the value, so it can redact that address everywhere it saves it
  // (conxa_core/redact.py). Only through Studio's own binding: never relayed to a parent page.
  function _noteSecret(raw) {
    const v = String(raw || "");
    const fn = window["__skillReport"];
    if (v.length < 4 || typeof fn !== "function") return;
    try { fn({ _secret: _sha256Hex(v) }); } catch (_e) {}
  }
  // SHA-256 of a string's UTF-8 bytes, hex. Synchronous and self-contained: crypto.subtle is missing on plain-http
  // pages, which are exactly the ones that send forms by GET. Matches conxa_core.redact.secret_hash.
  function _sha256Hex(text) {
    const bytes = Array.from(unescape(encodeURIComponent(text)), (c) => c.charCodeAt(0));
    const K = [];
    const H = [];
    let n = 2;
    for (let found = 0; found < 64; n++) {
      let prime = true;
      for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
      if (!prime) continue;
      if (found < 8) H[found] = (Math.pow(n, 1 / 2) * 4294967296) | 0;
      K[found++] = (Math.pow(n, 1 / 3) * 4294967296) | 0;
    }
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (let s = 56; s >= 0; s -= 8) bytes.push(s >= 32 ? Math.floor(bitLen / 4294967296) >>> (s - 32) & 255 : (bitLen >>> s) & 255);
    const w = new Array(64);
    for (let off = 0; off < bytes.length; off += 64) {
      for (let t = 0; t < 16; t++) w[t] = (bytes[off + 4 * t] << 24) | (bytes[off + 4 * t + 1] << 16) | (bytes[off + 4 * t + 2] << 8) | bytes[off + 4 * t + 3];
      for (let t = 16; t < 64; t++) {
        const a = w[t - 15], b = w[t - 2];
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
        const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let t = 0; t < 64; t++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[t] + w[t]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    return H.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
  }
  function report(payload) {
    if (payload && payload.action && !payload._amend && !payload.uid) {
      payload.bridge = _bridgeId;
      payload.seq = ++_seq;
      payload.uid = _bridgeId + "-" + payload.seq;
    }
    const fn = window["__skillReport"];
    if (typeof fn === "function") {
      return fn(payload);
    }
    // Fallback for iframes where the Playwright binding isn't available
    if (window !== window.top) {
      try {
        window.parent.postMessage({ __skillBridgeRelay__: true, payload }, "*");
      } catch (_e) {}
    }
  }

  function finalizeState(payload) {
    const after = pageFingerprint();
    return finalizeStateWithAfter(payload, after);
  }

  // Click (and click-family: dblclick/right_click) is the action most likely to trigger a
  // meaningful DOM change — a dropdown, panel, or dialog appearing — but the click listener runs
  // in the CAPTURE phase, before the page's own bubble-phase handler (e.g. React's delegated
  // onClick) has even fired, let alone re-rendered. Calling finalizeState() synchronously there
  // always diffs the page against itself: dom_diff comes back empty on effectively every click.
  // Wait for the DOM to go quiet (or a max ceiling, for network-driven updates that never fully
  // settle) before capturing the "after" snapshot, mirroring the existing hover/drag_drop
  // deferral pattern below but with an actual mutation-based settle instead of a fixed frame.
  let _finalizeQueue = Promise.resolve();

  function _waitForDomSettle(quietMs, maxWaitMs) {
    return new Promise((resolve) => {
      let done = false;
      let quietTimer = null;
      let mo = null;
      function finish() {
        if (done) return;
        done = true;
        if (quietTimer) clearTimeout(quietTimer);
        clearTimeout(maxTimer);
        try { mo && mo.disconnect(); } catch (_e) {}
        resolve();
      }
      function scheduleQuiet() {
        if (quietTimer) clearTimeout(quietTimer);
        quietTimer = setTimeout(finish, quietMs);
      }
      const maxTimer = setTimeout(finish, maxWaitMs);
      try {
        mo = new MutationObserver(scheduleQuiet);
        mo.observe(document.documentElement || document, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true,
        });
      } catch (_e) {
        mo = null;
      }
      scheduleQuiet();
    });
  }

  // ── what the app displayed while it finished the work (Proof of Done) ───────────────────────────
  const _PROGRESS_RE = /\b(uploading|processing|saving|sending|submitting|importing|exporting|converting|preparing|syncing|loading|in progress|please wait)\b|(^|[^\d.])\d{1,2}\s?%/i;
  const _COMMIT_WORD_RE = /\b(save|submit|send|upload|import|export|create|publish|delete|remove|pay|confirm|apply|add|post|share|finish|done|attach)\b/i;

  // An action that probably starts background work: choosing a file, or pressing a commit-worded button.
  function _startsWork(payload) {
    try {
      const a = payload && payload.action && payload.action.action;
      if (a === "upload_intent") return true;
      if (a !== "click") return false;
      const t = payload.target || {};
      return _COMMIT_WORD_RE.test([t.inner_text, t.aria_label, t.name, t.label_text].filter(Boolean).join(" "));
    } catch (_e) { return false; }
  }

  // Status lines AND progress windows. _surfaceTexts() only reads live regions; an upload tray is usually a
  // plain (non-modal) dialog, so those are read here too. Never the person's data: the caller reduces
  // every text to value-free words before it is kept.
  function _watchTexts() {
    const out = _surfaceTexts().map((line) => line.slice(line.indexOf("\t") + 1));
    try {
      const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 200);
      for (const el of document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const t = clean(el.innerText || el.textContent);
        if (t && out.length < 24 && !out.includes(t)) out.push(t);
      }
    } catch (_e) {}
    return out;
  }

  function _progressVisible() {
    try {
      for (const el of document.querySelectorAll('[aria-busy="true"], [role="progressbar"], progress')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return true;
      }
    } catch (_e) {}
    return _watchTexts().some((t) => _PROGRESS_RE.test(t));
  }

  // The surfaces (a dialog, a live region) that SHOW work in progress right now: where a progress text sits, and the
  // surface around a visible progress bar. A result belongs to the surface that showed the progress; a window
  // announcement or a tooltip elsewhere on the page is not what the app said about this work.
  const _SURFACE_SEL = '[role="dialog"], [role="alertdialog"], dialog[open], [role="alert"], [aria-live="assertive"], [role="status"], [aria-live="polite"]';
  function _progressHosts() {
    const hosts = new Set();
    try {
      for (const el of document.querySelectorAll(_SURFACE_SEL)) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (_PROGRESS_RE.test(String(el.innerText || el.textContent || ""))) hosts.add(el);
      }
      for (const bar of document.querySelectorAll('[aria-busy="true"], [role="progressbar"], progress')) {
        const r = bar.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const host = bar.closest(_SURFACE_SEL);
        if (host) hosts.add(host);
      }
    } catch (_e) {}
    return hosts;
  }

  // The visible surfaces with their text, so a text can be tied back to the surface that carries it.
  function _watchSurfaces() {
    const out = [];
    try {
      const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 200);
      for (const el of document.querySelectorAll(_SURFACE_SEL)) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const t = clean(el.innerText || el.textContent);
        if (t) out.push({ text: t, el });
      }
    } catch (_e) {}
    return out;
  }

  const _sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Keeps watching ONLY while progress is on screen. Records that progress was seen and the value-free
  // words of what the page said once it ended (e.g. "upload complete"). Adds nothing for an action
  // that shows no progress. Observation only: it never touches the page.
  // `probe` is the payload's act-time state (the payload itself has already left the page). Resolves to the
  // post_watch object, or null when the action showed no progress of its own.
  async function _watchPostAction(probe) {
    const t0 = Date.now();
    // The texts on screen when the person acted (taken then, see finalizeStateAfterSettle). Falls back to the
    // live regions alone for a probe that has none.
    const before = new Set((probe && probe.watch_before) || ((probe && probe.surfaces_before) || []).map((l) => l.slice(l.indexOf("\t") + 1)));
    if (!_progressVisible()) return null;
    // Progress already on screen when the person acted belongs to something earlier (another upload's tray).
    // Only a progress text that is new since the act counts as this action's.
    if (probe && probe.progress_before && !_watchTexts().some((t) => !before.has(t) && _PROGRESS_RE.test(t))) return null;
    _openWatches++;
    try {
      return await _runWatch(t0, before);
    } finally {
      _openWatches--;
    }
  }

  async function _runWatch(t0, before) {
    // What the page said WHILE the work was going on. It tells the progress words of this app in its own language
    // (a German "wird hochgeladen"), and keeps those lines out of the "what it said when done" list below.
    // A text is progress only if it WENT AWAY by the time the work ended. A text seen while a progress bar was up
    // but still on screen at the end is the result ("1 upload complete"), whatever else was showing beside it.
    const progressTexts = new Set();
    const hosts = new Set();   // the surfaces that showed the progress: the result is read from these only
    const noteProgress = () => {
      for (const text of _watchTexts()) {
        if (before.has(text)) continue;
        progressTexts.add(text);
      }
      for (const h of _progressHosts()) hosts.add(h);
    };
    noteProgress();
    let lastBusy = Date.now();
    while (Date.now() - t0 < postWatchMaxMs && !_cutAll) {
      await _sleep(250);
      if (_progressVisible()) { lastBusy = Date.now(); noteProgress(); }
      else if (Date.now() - lastBusy >= postWatchQuietMs) break;
    }
    const final = [];
    const endTexts = _watchTexts();
    const stillShown = new Set(endTexts);
    const progressWords = [];
    for (const text of progressTexts) {
      if (!_cutAll && stillShown.has(text)) continue; // still there when the work ended: the result, not progress
      for (const w of _valueFreeWords(text)) if (progressWords.length < 12 && !progressWords.includes(w)) progressWords.push(w);
    }
    // A watch cut short by Stop never saw the work end, so it must not claim any "done" words.
    if (!_cutAll) {
      // What the app said about THIS work is on the surface that showed its progress. A window announcement
      // ("maximized") or a tooltip is a live region too but sits elsewhere. When no progress surface can be named,
      // or none of them says anything new, every new text still counts, as before.
      const related = (el) => { for (const h of hosts) if (h === el || h.contains(el) || el.contains(h)) return true; return false; };
      const fromProgressSurface = new Set(_watchSurfaces().filter((s) => hosts.size && related(s.el)).map((s) => s.text));
      const candidates = endTexts.filter((t) => !before.has(t) && !_PROGRESS_RE.test(t));
      const scoped = candidates.filter((t) => fromProgressSurface.has(t));
      for (const text of (scoped.length ? scoped : candidates)) {
        if (before.has(text) || _PROGRESS_RE.test(text)) continue;
        const words = _valueFreeWords(text);
        if (words.length) final.push({ kind: "status", words });
        if (final.length >= 3) break;
      }
    }
    const watch = { progress_seen: true, waited_ms: Date.now() - t0, final_status: final, progress_words: progressWords };
    if (_cutAll) watch.cut_by_stop = true;
    return watch;
  }

  // The step itself leaves the page at once. What the page did afterwards (state change, DOM diff, post
  // condition, the app's words, and later the progress watch) follows as amendments keyed by the step's uid, so
  // nothing the person did can be held back by, or lost with, the waiting. A step whose amendment never arrives
  // is simply one with an unknown effect. The settle itself is still queued in submission order so two fast
  // clicks can never have their state_change/dom_diff reported out of sequence; the (long) watch is not.
  function finalizeStateAfterSettle(payload, quietMs, maxWaitMs) {
    const probe = payload.state_probe;
    let watches = false;
    try {
      watches = _startsWork(payload);
      if (watches) { probe.progress_before = _progressVisible(); probe.watch_before = _watchTexts(); }
    } catch (_e) { watches = false; }
    const row = Object.assign({}, payload);
    delete row.state_probe;
    row.state_change = { before: probe.before, after: "" };
    report(row);
    const uid = row.uid;
    _finalizeQueue = _finalizeQueue
      .then(() => _waitForDomSettle(quietMs, maxWaitMs))
      // A box that is fading out is still in the page when the page first goes quiet: read it again after its
      // transition, or the close is recorded as "nothing happened" (WF-9 thank-you dialog).
      .then(() => (probe.dialog_before && _queryOpenDialog() ? _sleep(400) : null))
      .then(() => {
        _applyAfter(payload, pageFingerprint());
        const dc = payload.date_context;
        report({
          _amend: uid,
          target_label_text: _lateLabel(payload, probe.el),
          state_change: payload.state_change,
          post_condition: payload.post_condition,
          surface_context: payload.surface_context,
          date_field_after: dc && dc.field_display_value_after != null ? dc.field_display_value_after : null,
        });
        if (watches) {
          _watchPostAction(probe)
            .then((watch) => { if (watch) report({ _amend: uid, post_watch: watch }); })
            .catch(() => {});
        }
      })
      .catch(() => {});
    return _finalizeQueue;
  }

  // A caption that was not on the page yet when the step was taken (a late-rendered form) is read again once the
  // page has settled. Only for a step that has none: a caption is never overwritten.
  function _lateLabel(payload, el) {
    try {
      if ((payload.target && payload.target.label_text) || !el || !el.isConnected) return null;
      return captureAssociatedLabel(el) || null;
    } catch (_e) { return null; }
  }

  function finalizeStateWithAfter(payload, after) {
    const el = payload.state_probe && payload.state_probe.el;   // _applyAfter drops the probe
    _applyAfter(payload, after);
    const sent = report(payload);
    if (el && !(payload.target && payload.target.label_text)) {
      _finalizeQueue = _finalizeQueue
        .then(() => _waitForDomSettle(300, 1500))
        .then(() => {
          const label = _lateLabel(payload, el);
          if (label && payload.uid) report({ _amend: payload.uid, target_label_text: label });
        })
        .catch(() => {});
    }
    return sent;
  }

  function _applyAfter(payload, after) {
    const domAfter = interactiveSignature();
    const domBefore = payload.state_probe && payload.state_probe.dom_before ? payload.state_probe.dom_before : "";
    payload.state_change = {
      before: payload.state_probe.before,
      after,
      // DOM diff: elements added/removed since the action fired
      dom_diff: _computeDomDiff(domBefore, domAfter),
      // Words that appeared on this same page after the action (null when none, or when the page was left).
      result_diff: (function () {
        try {
          const before = payload.state_probe && payload.state_probe.result_before;
          if (typeof before !== "string") return null;
          return _computeDomDiff(before, resultSignature());
        } catch (_e) { return null; }
      })(),
    };
    // Feed the recent-appearance ring buffer (Priority 2) — a second consumer of this same
    // dom_diff, used by the *next* action's detectOptionalContainer to tell "just appeared" from
    // "was always there".
    _rememberDomDiffAdded(payload.state_change.dom_diff);
    // Post-condition distillation (recording-next-steps.md Priority 1): classify the delta we
    // already captured above into a small structured signal the compiler can turn into a
    // *specific* assertion (dialog opened / value committed / navigated) instead of a generic
    // state-change check. Plain DOM reads only — no LLM, no new capture pass.
    try {
      payload.post_condition = buildPostCondition(payload, payload.state_probe);
    } catch (_e) {
      payload.post_condition = null;
    }
    // What the app SAID in response (a new alert / status line / invalid-field message), as value-free
    // words. Tells a later reader that a step was followed by an error or a notice, even though no
    // popup opened. Observation only: nothing here becomes a step.
    try {
      payload.surface_context = buildSurfaceContext(payload.state_probe);
    } catch (_e) {
      payload.surface_context = null;
    }
    delete payload.state_probe;
    // What the field holds after the pick: lets the compiler tell a day click that set a date
    // (value changed) from a click in a calendar app (nothing changed), by outcome and not by
    // the widget's class names.
    const dc = payload.date_context;
    if (dc && dc.__fieldEl) {
      try {
        dc.field_display_value_after = readEditableValue(dc.__fieldEl);
        const shown = dc.__copy ? readEditableValue(dc.__copy.el) : "";
        if (dc.field_display_value_after === dc.field_display_value && shown && shown !== dc.__copy.before) dc.field_display_value_after = shown;
      } catch (_e) {}
    }
  }

  // ── what the app said (EXEC-49 G9) ──────────────────────────────────────────────────────────
  // `dom_diff` only sees interactive elements, so a toast or an inline error (plain text in a live
  // region) never showed up in a recording. These helpers read the live regions directly.
  function _surfaceTexts() {
    const out = [];
    const seen = new Set();
    const clean = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 200);
    const visible = (el) => {
      try {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
      } catch (_e) { return false; }
    };
    const add = (kind, text) => {
      const t = clean(text);
      const key = kind + "\t" + t;
      if (t && !seen.has(key) && out.length < 16) { seen.add(key); out.push(key); }
    };
    try {
      for (const el of document.querySelectorAll('[role="alert"], [aria-live="assertive"], [role="status"], [aria-live="polite"]')) {
        if (!visible(el)) continue;
        const loud = el.getAttribute("role") === "alert" || el.getAttribute("aria-live") === "assertive";
        add(loud ? "alert" : "status", el.innerText || el.textContent);
      }
      for (const el of document.querySelectorAll('[aria-invalid="true"]')) {
        if (!visible(el)) continue;
        const ids = ((el.getAttribute("aria-errormessage") || "") + " " + (el.getAttribute("aria-describedby") || "")).split(/\s+/).filter(Boolean);
        add("invalid", ids.map((id) => { const n = document.getElementById(id); return n ? (n.innerText || n.textContent) : ""; }).join(" "));
      }
    } catch (_e) {}
    return out;
  }

  // Words only, never the text: quoted spans, e-mail addresses, addresses and anything with a digit
  // are dropped, so a customer's name or record number never rides along in a recording's metadata.
  function _valueFreeWords(text) {
    const stripped = String(text || "")
      .replace(/"[^"]*"|(?<![A-Za-z0-9])'[^']*'(?![A-Za-z0-9])|\u201C[^\u201D]*\u201D|\u2018[^\u2019]*\u2019/g, " ")
      .replace(/\S+@\S+/g, " ")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/\S*\d\S*/g, " ");
    const words = [];
    for (const w of stripped.toLowerCase().split(/[^\p{L}]+/u)) {
      if (w.length > 2 && !words.includes(w)) words.push(w);
      if (words.length >= 10) break;
    }
    return words;
  }

  function buildSurfaceContext(probe) {
    const before = new Set((probe && probe.surfaces_before) || []);
    const items = [];
    for (const line of _surfaceTexts()) {
      if (before.has(line)) continue;
      const tab = line.indexOf("\t");
      const words = _valueFreeWords(line.slice(tab + 1));
      if (words.length) items.push({ kind: line.slice(0, tab), words });
      if (items.length >= 3) break;
    }
    return items.length ? { items } : null;
  }

  function _computeDomDiff(before, after) {
    if (!before && !after) return null;
    const beforeSet = new Set((before || "").split("\n").filter(Boolean));
    const afterSet  = new Set((after || "").split("\n").filter(Boolean));
    const added   = Array.from(afterSet).filter(l => !beforeSet.has(l)).slice(0, 20);
    const removed = Array.from(beforeSet).filter(l => !afterSet.has(l)).slice(0, 20);
    if (!added.length && !removed.length) return null;
    return { added, removed };
  }

  function _queryOpenDialog() {
    try {
      return document.querySelector('[role="dialog"],[role="alertdialog"],[aria-modal="true"],dialog[open]');
    } catch (_e) {
      return null;
    }
  }

  // Action kinds whose direct effect is "the field now holds a committed value" — the enforced
  // post-condition for these is what the field reads back as, not the generic DOM delta.
  const _VALUE_SET_ACTIONS = ["type", "fill", "select", "select_option", "set_checkbox", "set_radio", "date_pick"];

  /** Stable, Playwright-usable selector for a dialog/interstitial container (id > stable attrs >
   * role > full CSS path) — feeds the compiler's selector_present assertion. */
  function buildDialogSignal(dialogEl) {
    if (!dialogEl || dialogEl.nodeType !== 1) return null;
    if (dialogEl.id) return "#" + cssEscapeIdent(dialogEl.id);
    const stable = buildStableSelector(dialogEl);
    if (stable) return stable;
    const role = dialogEl.getAttribute("role") || (dialogEl.getAttribute("aria-modal") === "true" ? "dialog" : null);
    if (role) return `[role="${role}"]`;
    return buildCssPath(dialogEl) || null;
  }

  /** Classify the already-captured before/after evidence into one small structured signal.
   * Priority order (single classified_effect per event, most specific first): navigation >
   * dialog open/close > aria-expanded flip > value commit > generic content change > none. */
  function buildPostCondition(payload, probe) {
    const actionKind = payload.action && payload.action.action;
    const el = probe && probe.el;
    const beforeUrl = (payload.page && payload.page.url) || "";
    const afterUrl = location.href;

    let classified_effect = "none";
    let value_readback = null;
    let url_delta = null;
    let dialog_signal = null;

    if (afterUrl !== beforeUrl) {
      classified_effect = "navigation";
      url_delta = { before: beforeUrl, after: afterUrl };
    } else {
      const dialogNow = _queryOpenDialog();
      const dialogWasOpen = !!(probe && probe.dialog_before);
      if (!!dialogNow !== dialogWasOpen) {
        classified_effect = dialogNow ? "dialog_opened" : "dialog_closed";
        if (dialogNow) {
          try { dialog_signal = buildDialogSignal(dialogNow); } catch (_e) {}
        }
      } else if (
        el && el.getAttribute && probe &&
        probe.expanded_before !== el.getAttribute("aria-expanded")
      ) {
        classified_effect = "expansion";
      } else if (_VALUE_SET_ACTIONS.indexOf(actionKind) >= 0) {
        classified_effect = "value_set";
        if (el) {
          try {
            value_readback = isSensitiveEditable(el) ? "{{REDACTED}}" : readEditableValue(el);
          } catch (_e) {}
        }
      } else if (payload.state_change && payload.state_change.dom_diff) {
        classified_effect = "content_change";
      }
    }

    return { classified_effect, value_readback, url_delta, dialog_signal };
  }

  // ─── Conditional-state observation (recording-next-steps.md Priority 2) ───────────────────
  // Ring buffer of recently-added interactive-element signatures (fed by P1's dom_diff.added,
  // one entry per finalized action) — lets a later action's container detection distinguish
  // "this banner just appeared" from "this banner was always on the page".
  const _RECENT_ADDED_MAX = 5;
  let _recentAddedSets = [];

  function _rememberDomDiffAdded(domDiff) {
    if (!domDiff || !domDiff.added || !domDiff.added.length) return;
    _recentAddedSets.push(new Set(domDiff.added));
    if (_recentAddedSets.length > _RECENT_ADDED_MAX) _recentAddedSets.shift();
  }

  // true = confirmed recently added; false = ring buffer had data but no overlap; null =
  // unconfirmable (empty buffer, e.g. first action of the session, or container has no
  // interactive descendants to fingerprint) — callers treat null like true (harmless to stamp).
  function _containerAppearedRecently(containerEl) {
    if (!_recentAddedSets.length) return null;
    let sig = "";
    try { sig = interactiveSignature(containerEl); } catch (_e) { return null; }
    const lines = sig.split("\n").filter(Boolean);
    if (!lines.length) return null;
    for (const set of _recentAddedSets) {
      for (const line of lines) {
        if (set.has(line)) return true;
      }
    }
    return false;
  }

  // Small, legible heuristic list — real-world consent/banner tooling id/class tokens.
  const _OPTIONAL_BANNER_TOKENS = /\b(cookie|consent|gdpr|onetrust|truste|banner)\b/i;

  function _optionalContainerStrength(node) {
    if (!node || node.nodeType !== 1 || !node.getAttribute) return null;
    const role = (node.getAttribute("role") || "").toLowerCase();
    const ariaModal = (node.getAttribute("aria-modal") || "").toLowerCase();
    if (role === "dialog" || role === "alertdialog" || ariaModal === "true") return "dialog";
    if (node.tagName === "DIALOG" && node.hasAttribute("open")) return "dialog";
    const haystack = `${node.id || ""} ${node.className || ""}`.toLowerCase();
    if (_OPTIONAL_BANNER_TOKENS.test(haystack)) return "banner";
    return null;
  }

  // EZ-87: the words a dropdown shows. A drawn one (react-select) keeps its input empty and writes the choice beside it;
  // its placeholder is what aria-describedby names. The runtime reads it the same way (page_scripts/boxes.js::shownValue):
  // change both together (runtime/test/fixtures/react_select_picker.html).
  function _shownValue(el) {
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

  // The outermost one: a form's own inner dialog and the footer beside it are one box.
  function _dialogOf(node) {
    let found = null;
    for (let cur = node; cur && cur.nodeType === 1; cur = cur.parentElement) {
      if (_optionalContainerStrength(cur) === "dialog") found = cur;
    }
    return found;
  }

  // Dropdowns the person changed: what one showed when they first pressed it or typed at it is kept, and it counts as
  // used only if it shows something else at the send. Opening one to look is not using it.
  const _PICKERS = 'select,[role="combobox"],button[aria-haspopup]';
  const _firstShown = new Map();
  // A list button is often drawn anew after a pick, so it is known by its caption in its dialog, not by its node.
  function _pickerKey(box) {
    if (box.tagName !== "BUTTON" || box.getAttribute("role") === "combobox") return box;
    const dialog = _dialogOf(box);
    return `${dialog ? elementRef(dialog) : ""}|${String(box.getAttribute("aria-label") || "").split(":")[0]}`;
  }
  function _pickerAt(node) {
    const el = node && node.closest ? node : node && node.parentElement;
    if (!el) return null;
    const own = el.closest(_PICKERS);
    if (own) return own;
    if (el.closest("button,a,input,textarea")) return null;
    // A drawn dropdown is pressed on the box around its input.
    for (let cur = el, depth = 0; cur && depth < 6 && !cur.matches('form,[role="dialog"],body'); depth++, cur = cur.parentElement) {
      const boxes = cur.querySelectorAll('[role="combobox"]');
      if (boxes.length) return boxes.length === 1 ? boxes[0] : null;
    }
    return null;
  }
  for (const type of ["pointerdown", "keydown"]) {
    onDoc(type, (ev) => {
      if (!ev.isTrusted) return;
      const box = _pickerAt(eventTargetFromPath(ev));
      if (box && !_firstShown.has(_pickerKey(box))) _firstShown.set(_pickerKey(box), _shownValue(box));
    }, true);
  }

  /** EZ-87: a submit press of a form inside a dialog records the dropdowns that dialog shows (select, combobox, or a
   * list button named "Caption: value"; they can sit outside the form): the value shown, the visible label, and whether
   * the person changed it. The page may have filled it on its own (a last-used space), so the compiler asks about the
   * unchanged ones, and those carry their own element description so a step can be built for them. Never text or
   * password boxes. */
  function buildDialogPickers(el) {
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    const type = (el.getAttribute("type") || "").toLowerCase();
    const isSubmit = (tag === "button" && (type === "" || type === "submit")) || (tag === "input" && (type === "submit" || type === "image"));
    const form = isSubmit ? (el.form || (el.closest ? el.closest("form") : null)) : null;
    if (!form) return null;
    const dialog = _dialogOf(form);
    if (!dialog) return null;
    const pickers = Array.from(dialog.querySelectorAll(_PICKERS)).filter((p) => isVisibleElement(p)
      && (p.tagName !== "BUTTON" || p.getAttribute("role") === "combobox"
        || (/^(true|listbox|menu)$/.test(p.getAttribute("aria-haspopup")) && !p.closest('[role="toolbar"],[role="menubar"]') && _shownValue(p)))).slice(0, 8);
    if (!pickers.length) return null;
    return pickers.map((p) => {
      const button = p.tagName === "BUTTON" && p.getAttribute("role") !== "combobox";
      const entry = {
        kind: button ? "button" : p.tagName === "SELECT" ? "select" : "combobox",
        label: button ? p.getAttribute("aria-label").split(":")[0].trim()
          : captureAssociatedLabel(p) || p.getAttribute("aria-label") || "",
        value: _shownValue(p),
        engaged: _firstShown.has(_pickerKey(p)) && _firstShown.get(_pickerKey(p)) !== _shownValue(p),
      };
      // A "label" that is just the shown words is the value read as its own caption: not a name.
      if (!entry.engaged && entry.value && entry.label && entry.label !== entry.value) {
        const d = serializeTarget(p, "observe", null);
        entry.element = {
          target: d.target, selectors: d.selectors, semantic: d.semantic, anchors: d.anchors, context: d.context,
          section_heading: d.section_heading, shadow_path: d.shadow_path, visual: d.visual_placeholder,
        };
      }
      return entry;
    });
  }

  /** Full picture of the dialog `el` sits inside: title, message and EVERY visible button, with the
   * clicked one marked. Observation only. Lets the compiler tell a decision ("Replace / Keep both /
   * Cancel") from a dismissable popup instead of seeing just the one winning click. Null when `el`
   * is not inside a dialog-strength container (banners are deliberately not described here). */
  function buildDialogContext(el) {
    let container = null;
    let cur = el;
    for (let depth = 0; depth < 10 && cur && cur.nodeType === 1; depth++) {
      if (_optionalContainerStrength(cur) === "dialog") { container = cur; break; }
      const tag = cur.tagName ? cur.tagName.toLowerCase() : "";
      if (tag === "body" || tag === "html") break;
      cur = cur.parentElement;
    }
    if (!container) return null;
    const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
    let title = "";
    const labelledBy = container.getAttribute("aria-labelledby");
    if (labelledBy) {
      const t = document.getElementById(labelledBy.split(/\s+/)[0]);
      if (t) title = clean(t.textContent);
    }
    if (!title) title = clean(container.getAttribute("aria-label"));
    if (!title) {
      const h = container.querySelector("h1,h2,h3,h4,[role=heading]");
      if (h) title = clean(h.textContent);
    }
    const btnNodes = Array.from(container.querySelectorAll("button,[role=button],input[type=button],input[type=submit]"))
      .filter(isVisibleElement)
      .slice(0, 8);
    const buttons = btnNodes.map((b) => {
      const text = clean(b.textContent || b.value);
      return {
        tag: b.tagName.toLowerCase(),
        role: b.getAttribute("role") || "button",
        name: clean(b.getAttribute("aria-label")) || text,
        text: text.slice(0, 80),
        testid: b.getAttribute("data-testid") || "",
        id: b.id || "",
        chosen: b === el || b.contains(el),
      };
    });
    if (!buttons.length) return null;
    const message = clean(container.textContent).slice(0, 300);
    const hasFields = !!container.querySelector(
      "input:not([type=button]):not([type=submit]):not([type=hidden]):not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]"
    );
    // Does it block the page behind it? Only a modal dialog does. The compiler needs this to tell a question
    // from a notice panel built as a dialog (an upload tray), which the person can ignore.
    let modal = container.getAttribute("aria-modal") === "true";
    try { if (container.tagName === "DIALOG" && container.matches(":modal")) modal = true; } catch (_) { /* old engine */ }
    return {
      kind: "dom",
      container_signal: buildDialogSignal(container) || "",
      role: container.getAttribute("role") || (container.tagName === "DIALOG" ? "dialog" : ""),
      title: title.slice(0, 120),
      message,
      has_fields: hasFields,
      modal,
      buttons,
    };
  }

  // What the popup an action was made in says. A run compares it before it repeats a recorded close
  // (runtime/app/page_scripts/dialogs.js::popupWords is the same function; change both together).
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

  /** Walk up from el (bounded) looking for a dialog/consent-banner container. Returns
   * {containerEl, container_signal, strength} or null. Observation only — never probes,
   * never clicks anything; just reports what the human's own action happened to be inside of. */
  function detectOptionalContainer(el) {
    let cur = el;
    for (let depth = 0; depth < 10 && cur; depth++) {
      const strength = _optionalContainerStrength(cur);
      if (strength) {
        return { containerEl: cur, container_signal: buildDialogSignal(cur), strength };
      }
      const tag = cur.tagName ? cur.tagName.toLowerCase() : "";
      if (tag === "body" || tag === "html") break;
      cur = cur.parentElement;
    }
    return null;
  }

  /** {kind: "try_dismiss", container_signal} when the target sits inside an optional
   * interstitial, else null. `role=dialog`/`aria-modal` is high-confidence on its own; a plain
   * id/class banner-token match is confirmed against the recent-appearance ring buffer when
   * there's data to check against — unconfirmable or confirmed cases still stamp (false
   * positives are harmless: an unconfirmed hint compiles to a required step, exactly as today,
   * until a human confirms it in Human Edit — see build.py). */
  function buildBranchHint(el) {
    const found = detectOptionalContainer(el);
    if (!found) return null;
    if (found.strength === "banner" && _containerAppearedRecently(found.containerEl) === false) {
      return null;
    }
    return { kind: "try_dismiss", container_signal: found.container_signal };
  }

  let inputTimer = null;
  let lastInputEl = null;
  const lastEditableValueByElement = new WeakMap();
  const _emptiedByPerson = new WeakSet(); // boxes the person emptied while they had the cursor in them
  // Boxes the person themselves pressed in, typed in or pasted into (a trusted event). A value that only appears in a box
  // with no such event is the page filling it in (a pre-filled search, EZ-33), not typing: the "changed without typing
  // events" fallbacks below skip it.
  const _engagedByPerson = new WeakSet();
  // MD-01: once the person has acted elsewhere, a box they have not edited since holds what the page wrote into it (a
  // picked suggestion or calendar day). `_lastAct` is what they last pressed or edited ("key": a recorded key press);
  // `_unsentEdit` holds the boxes with an edit of theirs not sent yet (one autofill edits several).
  let _lastAct = null;
  const _unsentEdit = new WeakSet();
  // A key that can change a box's text: a character (AltGr counts), an erase key, paste, cut, undo or redo. Alt, Shift,
  // Tab and the like engage nothing (the page's pre-fill stays its own).
  const _editsText = (ev) => ["Backspace", "Delete", "Insert", "Process", "Unidentified"].includes(ev.key)
    || ((ev.ctrlKey || ev.metaKey) && !ev.altKey
      ? "vxzy".includes(ev.key.toLowerCase()) || /^Key[VXZY]$/.test(ev.code)
      : ev.key.length === 1);
  // A page that does the paste, cut or drop itself cancels it, and then no "beforeinput" comes.
  for (const type of ["pointerdown", "keydown", "beforeinput", "input", "paste", "cut", "drop"]) {
    onDoc(type, (ev) => {
      if (!ev.isTrusted || (type === "keydown" && !_editsText(ev))) return;
      const box = type === "keydown" ? activeEditableTarget() : resolveEditableTarget(eventTargetFromPath(ev));
      if (!box) return;
      // Enter in a one-line box raises a "beforeinput" too; it writes nothing there.
      if (ev.inputType === "insertLineBreak" && box.tagName === "INPUT") return;
      _engagedByPerson.add(box);
      if (type !== "pointerdown") { _lastAct = box; _unsentEdit.add(box); }
    }, true);
  }
  function _pageWrote(box) {
    const edited = _unsentEdit.delete(box);
    if (edited || !_lastAct) return false;
    return !(_lastAct.nodeType === 1 && (_lastAct.contains(box) || box.contains(_lastAct)));
  }
  // Recorded by their "change" event only.
  const _DATE_TYPES = ["date", "datetime-local", "time", "month", "week"];
  // Custom date-picker detection: the field that last held focus, used to identify which
  // input/combobox a custom calendar grid belongs to when no aria-owns/aria-controls link
  // exists (see buildDateContext below).
  let _lastFocusedEditableForDate = null;

  function emitEditableChange(el, force) {
    const target = resolveEditableTarget(el);
    if (!target) return;
    // Typing is only what the person did in this box (EZ-61: a key released in the page after the address bar's Enter,
    // or a page script's own input event, must not turn the page's pre-filled text into a step).
    if (!_engagedByPerson.has(target)) return;
    // A native list is recorded by its "change" event only. Its keyboard and input echoes are the same pick, not typing.
    if (target.tagName && target.tagName.toLowerCase() === "select") return;
    // Nor is a date box: typing its year passes through 0002, 0020, 0202 (MD-05).
    if (target.tagName === "INPUT" && _DATE_TYPES.indexOf(inputTypeOf(target)) >= 0) return;
    // A box nobody can see (a page's own hidden copy, a signature field) is filled by the page, not typed (T-BUG-25).
    if (target !== deepActiveElement(document) && !isRenderedElement(target)) return;
    const compareValue = editableComparisonValue(target);
    const previous = lastEditableValueByElement.get(target);
    if (!force && previous === compareValue) return;
    lastEditableValueByElement.set(target, compareValue);
    if (_pageWrote(target)) return;
    // BUILD-117 (7): an empty box is typing only when it held text before (the person cleared it). One first seen
    // empty (a key released on the next page, a focus this bridge never saw) was never typed in: not a step.
    const empty = readEditableValue(target) === "";
    if (empty && previous === undefined && !target.defaultValue) return;
    // A box the person's own input did not empty was emptied by the page: a list closed (T-UX-30), or a pick took the text
    // and reset the search box while the cursor stayed in it (EZ-31). Not typing. One person's emptying counts once.
    if (empty && !_emptiedByPerson.has(target)) return;
    _emptiedByPerson.delete(target);
    // Changed while the person presses something else (an autocomplete fills the box from the suggestion pressed):
    // that is the press's effect, replayed by the press, not typing. Their own typing was sent at the press.
    if (_pressing && _pressing !== target && !(target.contains && target.contains(_pressing))) return;
    const sensitive = isSensitiveEditable(target);
    if (sensitive) _noteSecret(readEditableValue(target));
    const value = sensitive ? "{{REDACTED}}" : readEditableValue(target);
    const p = serializeTarget(target, "type", value);
    p.action.value = value;
    if (empty) p.cleared = true; // the box held text and is now empty: the compiler keeps this one as a step
    // BUILD-110 (2): the whole of this box's text was pasted from another box's copy. Only while it is exactly that.
    const pasted = sensitive ? null : _pastedInto.get(target);
    if (pasted && normClip(value) === pasted.text) p.pasted_from = pasted.ref;
    finalizeState(p);
  }

  // BUILD-110 (2), owner rule 2026-11-21: copy (or cut) in one box, paste in another. A copy counts only when it took
  // the box's whole text, and a paste only when it pasted exactly that text into a different box. Never for a secret box.
  let _clipSource = null;              // {ref, text}: the last copy or cut taken from a whole box
  const _pastedInto = new WeakMap();   // box -> {ref, text}: what was pasted into it, and from which box
  const normClip = (s) => String(s == null ? "" : s).replace(/\r\n/g, "\n");
  function _selectedText(box) {
    if (box && typeof box.selectionStart === "number" && typeof box.value === "string") {
      return box.value.substring(box.selectionStart, box.selectionEnd);
    }
    try { return String(window.getSelection() || ""); } catch (_e) { return ""; }
  }
  function _onCopy(ev) {
    _clipSource = null;
    const box = resolveEditableTarget(eventTargetFromPath(ev));
    if (!box || isSensitiveEditable(box)) return;
    const text = normClip(_selectedText(box));
    if (text && text === normClip(readEditableValue(box))) _clipSource = { ref: elementRef(box), text };
  }
  onDoc("copy", _onCopy, true);
  onDoc("cut", _onCopy, true);
  onDoc(
    "paste",
    (ev) => {
      const box = resolveEditableTarget(eventTargetFromPath(ev));
      if (!box) return;
      _pastedInto.delete(box);
      const src = _clipSource;
      let text = "";
      try { text = normClip(ev.clipboardData ? ev.clipboardData.getData("text/plain") : ""); } catch (_e) { text = ""; }
      if (!src || isSensitiveEditable(box) || src.ref === elementRef(box) || text !== src.text) return;
      _pastedInto.set(box, { ref: src.ref, text });
    },
    true
  );

  function scheduleInputFlush(el, force) {
    const target = resolveEditableTarget(el);
    if (!target) return;
    lastInputEl = target;
    if (inputTimer) clearTimeout(inputTimer);
    inputTimer = setTimeout(() => {
      inputTimer = null;
      const target = lastInputEl;
      if (!target) return;
      emitEditableChange(target, !!force);
    }, inputDebounceMs);
  }

  // Typing still waiting on its debounce is sent now, before the press that uses it (Enter, a Search click) or the
  // page's unload. Sent after, a replay presses Enter on the old text and types the new text on the next page. Never
  // forced: a value already sent is not sent again (a forced send after a Search click recorded the search twice).
  function flushPendingInput() {
    if (!inputTimer) return;
    clearTimeout(inputTimer);
    inputTimer = null;
    if (lastInputEl) emitEditableChange(lastInputEl, false);
  }

  function rememberEditableBaseline(el) {
    const target = resolveEditableTarget(el);
    if (!target) return;
    lastEditableValueByElement.set(target, editableComparisonValue(target));
  }

  function deepActiveElement(root) {
    let active = (root || document).activeElement;
    for (let depth = 0; depth < 8 && active && active.shadowRoot && active.shadowRoot.activeElement; depth++) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  }

  function activeEditableTarget() {
    return resolveEditableTarget(deepActiveElement(document));
  }

  // "Capture a value": the person pressed the button in Studio, so the NEXT click reads the element
  // instead of acting on it. It is reported as an `extract` event whose target is serialized exactly like
  // a click's (so it is found the same way at replay); the page never sees the click. One shot: capture
  // mode turns itself off, and Studio can switch it off early with window.__conxaCapture(false).
  let _captureNext = false;
  let _captureShape = "value"; // "rows": the click picks a whole table or list instead of one value
  window.__conxaCapture = function (on, shape) {
    _captureNext = !!on;
    _captureShape = _captureNext && shape === "rows" ? "rows" : "value";
    try { document.documentElement.style.cursor = _captureNext ? "crosshair" : ""; } catch (_e) {}
    return _captureNext;
  };
  // The table or list a click landed in: a <table>, a <ul>/<ol>, or the parent of three or more like siblings
  // (same tag and class) that holds the clicked element. null when the click is on no repeated structure.
  function _captureContainer(el) {
    const sig = (n) => (n.tagName || "") + "." + String(n.className && n.className.baseVal !== undefined ? n.className.baseVal : n.className || "");
    for (let n = el, depth = 0; n && n.nodeType === 1 && depth < 12; n = n.parentElement, depth++) {
      const tag = (n.tagName || "").toLowerCase();
      if (tag === "table") return n;
      if (tag === "ul" || tag === "ol") return n;
      if (tag === "body" || tag === "html") return null;
      const kids = Array.from(n.children);
      if (kids.length >= 3) {
        const counts = {};
        for (const k of kids) counts[sig(k)] = (counts[sig(k)] || 0) + 1;
        if (Math.max.apply(null, Object.values(counts)) >= 3 && n !== el) return n;
      }
    }
    return null;
  }
  // What the table or list is called: its caption or label, else the nearest heading before it.
  function _captureLabel(container) {
    const own = (container.getAttribute("aria-label") || "").trim() || ((container.querySelector && container.querySelector("caption")) || {}).textContent;
    if (own && own.trim()) return own.trim().slice(0, 60);
    for (let n = container, hops = 0; n && hops < 6; n = n.parentElement, hops++) {
      for (let p = n.previousElementSibling; p; p = p.previousElementSibling) {
        const t = (p.textContent || "").trim();
        if (/^h[1-6]$/i.test(p.tagName || "") && t) return t.slice(0, 60);
      }
    }
    return "";
  }
  function _captureSource(el) {
    const tag = (el.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" ? "value" : "text";
  }

  // The element as it was when the press began. A page may change or rebuild what was pressed before the click event
  // arrives (Wikipedia's search box turns from a "searchbox" into a "combobox" the moment it gets focus), and a replay
  // meets the element in that earlier state. Taken here, in the capture phase, before any page handler runs.
  let _pressed = null;
  let _pressing = null; // the element under a press still in progress (see emitEditableChange)
  let _lastEnterAt = 0; // set by the keydown listener below
  // A press or drag on a <canvas> (a drawing board, a canvas-drawn app such as Excalidraw) acts on pixels, not on an
  // element a replay could find again. Recorded as "unsupported_gesture" so the person is told plainly, never as a
  // click on whatever wraps the canvas (WF-8 8.12: a drawn rectangle became 4 clicks on the board that drew nothing).
  let _canvasPress = null;
  const _isCanvas = (el) => !!el && el.nodeType === 1 && String(el.tagName || "").toUpperCase() === "CANVAS";
  function _emitUnsupported(el, value) {
    try { finalizeState(serializeTarget(el, "unsupported_gesture", JSON.stringify(value))); } catch (_e) {}
  }
  // The same goes for a drag anywhere else (a custom slider, a sortable list) and for keys pressed while a drawing area
  // is being used: both are said to the person, never replayed (BUILD-110 (7)).
  let _dragFrom = null; // {el, x, y} of a press that would be a drag if it moved
  let _swallowClick = false; // the click that ends a drag is not a click
  let _drawingOn = null; // the canvas last pressed, until a press somewhere else
  let _drawingKeysSaid = false;
  // Presses whose drag means something we do record, or nothing: text boxes (selecting text), native sliders and
  // dropdowns, and a scroll bar.
  // Asked of the element itself and what it sits in, never of what it holds (resolveEditableTarget also looks inside).
  const _isTextBox = (el) => el.isContentEditable || !!(el.closest && el.closest("input, select, textarea"));
  function _dragIsOrdinary(el, ev) {
    if (_isTextBox(el)) return true;
    const scrolls = el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth;
    return scrolls && (ev.offsetX >= el.clientWidth || ev.offsetY >= el.clientHeight);
  }
  onDoc(
    "pointerup",
    (ev) => {
      const c = _canvasPress;
      _canvasPress = null;
      if (c) _emitUnsupported(c.el, { kind: "canvas", moved: Math.abs(ev.clientX - c.x) + Math.abs(ev.clientY - c.y) > 4 });
      const d = _dragFrom;
      _dragFrom = null;
      if (!d || Math.abs(ev.clientX - d.x) + Math.abs(ev.clientY - d.y) <= 10) return;
      const selection = window.getSelection && window.getSelection();
      if (selection && !selection.isCollapsed && String(selection).trim()) return; // selecting page text
      _pressed = null; // a list that re-renders under the drag must not turn it back into a click
      _swallowClick = true;
      setTimeout(() => { _swallowClick = false; }, 0); // the click, if any, is dispatched with this release
      _emitUnsupported(d.el, { kind: "drag", moved: true });
    },
    true
  );
  // A native drag-and-drop (recorded by "dragstart"/"drop") or a scroll takes the pointer away.
  onDoc("pointercancel", () => { _dragFrom = null; }, true);
  onDoc(
    "pointerdown",
    (ev) => {
      _pressed = null;
      if (_captureNext || ev.button !== 0) return;
      const el = eventTargetFromPath(ev);
      _dragFrom = null;
      if (_isCanvas(el)) {
        flushPendingInput();
        _canvasPress = { el, x: ev.clientX, y: ev.clientY };
        _drawingOn = el;
        _drawingKeysSaid = false;
        return;
      }
      _drawingOn = null;
      if (el && el.nodeType === 1 && ev.pointerType !== "touch" && !_dragIsOrdinary(el, ev)) {
        _dragFrom = { el, x: ev.clientX, y: ev.clientY };
      }
      const resolved = el && el.nodeType === 1 ? resolveMeaningfulTarget(el) : null;
      if (!resolved) return;
      flushPendingInput();
      // A value set in the box being left before this press, with no typing events (seen since it got focus).
      const focused = activeEditableTarget();
      if (focused && focused !== resolved && !focused.contains(resolved) && lastEditableValueByElement.has(focused) && _engagedByPerson.has(focused)) {
        emitEditableChange(focused, false);
      }
      _pressing = resolved;
      _lastAct = resolved;
      try { _pressed = { el: resolved, at: Date.now(), payload: serializeTarget(resolved, "click", null) }; } catch (_e) { _pressed = null; }
    },
    true
  );
  // A suggestion list that picks on press and removes the pressed option before the button is released never gets a
  // click event (OrangeHRM's employee box, WF-4 Leg A): the pick was lost and the list stayed open on replay. A press
  // whose element is gone by then, and that no click took, is recorded as that click.
  onDoc(
    "pointerup",
    () => {
      const p = _pressed;
      _pressing = null;
      setTimeout(() => {
        if (!p || _pressed !== p || p.el.isConnected) return;
        _pressed = null;
        finalizeStateAfterSettle(p.payload, clickSettleQuietMs, clickSettleMaxMs);
      }, 60);
    },
    true
  );
  // The press's description, when the click finishes the same press on the same element (changed in place) or on the
  // element the page put in its place (the pressed one is gone). Anything else is a different gesture.
  function pressedPayloadFor(resolved) {
    const p = _pressed;
    _pressed = null;
    if (!p || Date.now() - p.at > 2000) return null;
    return p.el === resolved || !p.el.isConnected ? p.payload : null;
  }

  // Ctrl/Cmd-click or middle-click on a link: the step that opens the new tab, marked so a run presses it the same way
  // (in the same tab it would replay wrongly, T-BUG-49; left out, only the recorded record's address remains, MD-11).
  // Sent at once: this page does not change, and the recorder must have it before the new tab shows up.
  function recordNewTabPress(el, ev) {
    const resolved = resolveMeaningfulTarget(el) || el;
    flushPendingInput();
    flushPendingHoverBeforeClick(resolved);
    const p = pressedPayloadFor(resolved) || serializeTarget(resolved, "click", null);
    p.new_tab = true;
    finalizeState(p);
    // The page handled the press itself, so no tab is coming: the next one opened by hand must not be given to it.
    setTimeout(() => { if (ev.defaultPrevented) report({ _no_tab: true }); }, 0);
  }
  // A link such a press opens a tab for: a web page, never a download, mail or phone link (no tab comes for those).
  function newTabLink(el) {
    try {
      const a = el.closest && el.closest("a[href]");
      return !!a && !a.hasAttribute("download") && /^https?:$/.test(new URL(a.getAttribute("href"), document.baseURI).protocol);
    } catch (_e) { return false; }
  }
  onDoc(
    "auxclick",
    (ev) => {
      const el = eventTargetFromPath(ev);
      if (ev.button === 1 && !_captureNext && el && el.nodeType === 1 && newTabLink(el)) recordNewTabPress(el, ev);
    },
    true
  );

  onDoc(
    "click",
    (ev) => {
      trace("event", { t: "click" });
      let el = eventTargetFromPath(ev);
      if (!el || el.nodeType !== 1) return;
      if (_isCanvas(el) && !_captureNext) return; // its press was recorded as a canvas gesture
      if (_swallowClick && !_captureNext) return; // the end of a drag, already recorded as one
      flushPendingInput();
      if (_captureNext) {
        ev.preventDefault();
        ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
        const rowsWanted = _captureShape === "rows";
        const container = rowsWanted ? _captureContainer(el) : null;
        // The thing pressed, when it holds words of its own: climbing to the button or heading around it read
        // "Star psf/requests" for a click on the count (T-BUG-41).
        const own = String(el.value || el.innerText || el.textContent || "").trim();
        const picked = container || (own ? el : resolveMeaningfulTarget(el) || el);
        window.__conxaCapture(false);
        const p = serializeTarget(picked, "extract", null);
        p.extract = container ? { source: "text", shape: "rows", label: _captureLabel(container) } : { source: _captureSource(picked) };
        const caption = !container && p.extract.source === "text" ? valueCaption(picked) : "";
        if (caption) p.extract.caption = caption;
        if (container) {
          // Pressing a link drawn as a button (Read, Borrow) while picking the list says that column is wanted: the read
          // keeps links with that button class, which it otherwise leaves out (EZ-53). The press itself does nothing.
          const btn = el.closest ? el.closest("a") : null;
          const tokens = btn ? String(btn.className && btn.className.baseVal !== undefined ? btn.className.baseVal : btn.className || "")
            .split(/\s+/).filter((t) => /(^|[-_])(btn|button)([-_]|$)/i.test(t)).slice(0, 4) : [];
          if (tokens.length) p.extract.button_classes = tokens;
          // Shown in the live list only, so the person sees what will be read before finishing (T-UX-27).
          const items = Array.from((container.querySelector("tbody") || container).children).map((c) => String(c.innerText || "").replace(/\s+/g, " ").trim()).filter(Boolean);
          p.capture_preview = `${items.length} rows, first: ${String(items[0] || "").slice(0, 60)}`;
          p.extract.recorded_rows = items.length;   // what the person saw picked: a run that reads fewer is flagged (EZ-51)
        }
        finalizeState(p);
        return;
      }
      // Enter in a form field makes the browser click the form's submit button; Enter on a focused button or link
      // clicks it. That click (no pointer: detail 0) is what the Enter step already does, so it is not a second step:
      // recorded too, a replay would press Enter and then click again, submitting twice.
      if (ev.detail === 0 && Date.now() - _lastEnterAt < 150) {
        _pressed = null;
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && newTabLink(el)) { recordNewTabPress(el, ev); return; }
      const resolved = resolveMeaningfulTarget(el);
      if (resolved && ev.isTrusted) _lastAct = resolved; // a press on a label clicks its box
      // A real click that matched nothing we know how to record. Say so (tag and role only, no text) so a
      // step that never became a row is counted instead of vanishing.
      if (!resolved && ev.isTrusted === true) {
        try { report({ _gap: { reason: "no_target", tag: (el.tagName || "").toLowerCase(), role: el.getAttribute("role") || "" } }); } catch (_e) {}
      }
      if (resolved) {
        flushPendingHoverBeforeClick(resolved);
        // ARIA radiogroup/listbox widgets (a <div role="radio">/[role="option"]) never fire a
        // native "change" event the way input[type=radio]/<select> do -- a click IS the whole
        // selection gesture. Recording it as a plain "click" would lose which option was picked
        // (see buildChoiceContext); record it as the same set_radio/select_option action a native
        // control would emit so the rest of the pipeline (dedupe, compiler, runtime) treats it
        // identically to any other multiple-choice selection.
        let ariaChoiceAction = null;
        try {
          const ctx = buildChoiceContext(resolved);
          if (ctx && (ctx.kind === "aria_radio" || ctx.kind === "aria_listbox")) {
            const picked = ctx.options.find((o) => o.selector === _selectorForElement(resolved));
            ariaChoiceAction = { action: ctx.kind === "aria_listbox" ? "select_option" : "set_radio", value: picked ? picked.value : "" };
          }
        } catch (_e) {}
        const pressed = pressedPayloadFor(resolved);
        const p = ariaChoiceAction
          ? serializeTarget(resolved, ariaChoiceAction.action, ariaChoiceAction.value)
          : pressed || serializeTarget(resolved, "click", null);
        _lastClicked = isEditableNode(resolved) ? { el: resolved, ref: elementRef(resolved), at: Date.now() } : null;
        finalizeStateAfterSettle(p, clickSettleQuietMs, clickSettleMaxMs);
        return;
      }
    },
    true
  );

  onDoc(
    "change",
    (ev) => {
      const el = eventTargetFromPath(ev);
      if (!el || el.nodeType !== 1) return;
      const editable = resolveEditableTarget(el);
      const target = editable || el;
      const tag = target.tagName.toLowerCase();
      if (tag === "select") {
        const val = "value" in target ? target.value : null;
        const p = serializeTarget(target, "select", val);
        finalizeState(p);
        return;
      }
      if (tag === "input") {
        const inputType = (target.getAttribute("type") || "text").toLowerCase();
        if (inputType === "file") {
          const files = Array.from(target.files || []).map(function(f) {
            return { name: f.name, size: f.size, type: f.type };
          });
          const p = serializeTarget(target, "upload_intent", JSON.stringify(files));
          finalizeStateAfterSettle(p, clickSettleQuietMs, clickSettleMaxMs);
          return;
        }
        if (inputType === "checkbox") {
          const p = serializeTarget(target, "set_checkbox", target.checked ? "true" : "false");
          finalizeState(p);
          return;
        }
        if (inputType === "radio") {
          const p = serializeTarget(target, "set_radio", target.value);
          finalizeState(p);
          return;
        }
        if (_DATE_TYPES.indexOf(inputType) >= 0) {
          const p = serializeTarget(target, "date_pick", target.value);
          finalizeState(p);
          return;
        }
        scheduleInputFlush(target);
        return;
      }
      if (editable) {
        scheduleInputFlush(editable);
      }
    },
    true
  );

  onDoc(
    "beforeinput",
    (ev) => {
      trace("event", { t: "beforeinput" });
      const editable = resolveEditableTarget(eventTargetFromPath(ev)) || activeEditableTarget();
      if (editable) scheduleInputFlush(editable);
    },
    true
  );

  onDoc(
    "input",
    (ev) => {
      trace("event", { t: "input" });
      const editable = resolveEditableTarget(eventTargetFromPath(ev));
      if (editable && ev.isTrusted && editable === deepActiveElement(document) && readEditableValue(editable) === "") _emptiedByPerson.add(editable);
      if (editable) scheduleInputFlush(editable);
    },
    true
  );

  onDoc(
    "keyup",
    () => {
      const editable = activeEditableTarget();
      if (editable) scheduleInputFlush(editable);
    },
    true
  );

  // BUILD-132: the box the person pressed stays the date field when a script then moves focus into a second box
  // inside its popup (Google Flights). A press elsewhere, Tab, Enter, or a picked day ends that: after the day the page may
  // move to the next date's box by itself, and the next day belongs to that box.
  let _pressedBox = null;
  onDoc(
    "pointerdown",
    (ev) => {
      if (!ev.isTrusted) return;
      const el = eventTargetFromPath(ev);
      const box = resolveEditableTarget(el);
      if (box && box.contains(el) && box.tagName !== "SELECT") {
        _pressedBox = _lastFocusedEditableForDate = box;
        return;
      }
      // A press on the pressed box's own calendar (next month, a day, Done) keeps it.
      const popup = el && el.closest ? el.closest('[role="dialog"]') : null;
      if (!(findCalendarRoot(el) || (_pressedBox && popup && !popup.contains(_pressedBox)))) _pressedBox = null;
      // The press itself was described before this listener ran, so its own day still belongs to the pressed box.
      let picked = null;
      try { picked = _pressedBox && buildDateContext(el); } catch (_e) {}
      if (picked && picked.role === "day") _pressedBox = null;
    },
    true
  );
  onDoc("keydown", (ev) => { if (ev.isTrusted && (ev.key === "Tab" || ev.key === "Enter")) _pressedBox = null; }, true);

  onDoc(
    "focusin",
    (ev) => {
      trace("event", { t: "focusin" });
      const focusEl = eventTargetFromPath(ev);
      rememberEditableBaseline(focusEl);
      const editable = resolveEditableTarget(focusEl);
      // A dropdown is never a date field; a calendar's own month/year one would replace the field it belongs to.
      if (editable && editable.tagName !== "SELECT" && !(_pressedBox && _pressedBox.isConnected)) _lastFocusedEditableForDate = editable;
    },
    true
  );

  onDoc(
    "focusout",
    (ev) => {
      trace("event", { t: "focusout" });
      const editable = resolveEditableTarget(eventTargetFromPath(ev));
      if (editable && _engagedByPerson.has(editable)) emitEditableChange(editable, false);
    },
    true
  );

  // The pane the page is drawn in can be resized (the page's height follows it). A shorter page can
  // clamp the scroll position, and the browser fires a scroll the person never made: not a step.
  let lastResizeAt = 0;
  window.addEventListener("resize", () => { lastResizeAt = Date.now(); }, { passive: true });
  let scrollTimer = null;
  window.addEventListener(
    "scroll",
    () => {
      if (Date.now() - lastResizeAt < 400) return;
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        scrollTimer = null;
        const el = document.documentElement;
        const p = serializeTarget(el, "scroll", null);
        p.visual_placeholder.bbox = { x: 0, y: 0, w: 0, h: 0 };
        finalizeState(p);
      }, scrollDebounceMs);
    },
    { passive: true }
  );

  onDoc(
    "dblclick",
    (ev) => {
      let el = eventTargetFromPath(ev);
      if (!el || el.nodeType !== 1 || _isCanvas(el)) return; // both presses were recorded as canvas gestures
      const resolved = resolveMeaningfulTarget(el);
      if (!resolved) return;
      const p = serializeTarget(resolved, "dblclick", null);
      finalizeStateAfterSettle(p, clickSettleQuietMs, clickSettleMaxMs);
    },
    true
  );

  onDoc(
    "contextmenu",
    (ev) => {
      let el = eventTargetFromPath(ev);
      if (!el || el.nodeType !== 1) return;
      if (_isCanvas(el)) { _emitCanvasGesture(el, false); return; }
      const resolved = resolveMeaningfulTarget(el) || el;
      const p = serializeTarget(resolved, "right_click", null);
      finalizeStateAfterSettle(p, clickSettleQuietMs, clickSettleMaxMs);
    },
    true
  );

  // Smart hover: record only when hovering a candidate reveals/enables actionable UI.
  // Opt-in per recording (see RecordWorkflowDialog's hover checkbox) — hover signals are
  // noisy enough to need heavy human review, so most recordings should never emit them.
  const hoverCaptureEnabled = CAP.hover_capture_enabled === true;
  const hoverDwellMs = Number(CAP.hover_dwell_ms) > 0 ? Number(CAP.hover_dwell_ms) : 400;
  const hoverActionableLimit = Number(CAP.hover_actionable_limit) > 0 ? Number(CAP.hover_actionable_limit) : 160;
  const hoverLocalLimit = Number(CAP.hover_local_limit) > 0 ? Number(CAP.hover_local_limit) : 60;
  const hoverOverlayLimit = Number(CAP.hover_overlay_limit) > 0 ? Number(CAP.hover_overlay_limit) : 80;
  const hoverActionableSelector = [
    "a[href]",
    "button",
    "input:not([type='hidden'])",
    "textarea",
    "select",
    "summary",
    "[role='button']",
    "[role='link']",
    "[role='menuitem']",
    "[role='menuitemcheckbox']",
    "[role='menuitemradio']",
    "[role='option']",
    "[role='tab']",
    "[role='treeitem']",
    "[role='combobox']",
    "[role='checkbox']",
    "[role='radio']",
    "[role='switch']",
    "[aria-haspopup]",
    "[aria-expanded]",
    "[onclick]",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");
  const hoverOverlaySelector = [
    "[role='menu']",
    "[role='menubar']",
    "[role='listbox']",
    "[role='dialog']",
    "[role='tooltip']",
    "[role='tree']",
    "[role='navigation']",
    "[aria-modal='true']",
    "[popover]",
    "aside",
    "details[open]",
  ].join(",");
  let hoverTimer = null;
  let pendingHover = null;
  let lastStableHoverSnapshot = null;
  let hoverBaselineTimer = null;

  function elementClassString(el) {
    if (!el) return "";
    if (typeof el.className === "string") return el.className;
    if (el.classList && el.classList.length) return Array.from(el.classList).join(" ");
    return "";
  }

  function elementTokenString(el) {
    if (!el || !el.getAttribute) return "";
    return [
      el.id || "",
      elementClassString(el),
      el.getAttribute("data-testid") || el.getAttribute("data-test-id") || "",
      el.getAttribute("data-test") || "",
      el.getAttribute("aria-label") || "",
      el.getAttribute("title") || "",
    ].join(" ");
  }

  function hasToken(el, pattern) {
    return pattern.test(elementTokenString(el));
  }

  // Rendered = the page has decided to show this element (display/visibility/opacity/size),
  // independent of where the viewport currently sits. This is what a hover reveal actually
  // changes: `display: none → block`. Scrolling does not change it.
  function isRenderedElement(el) {
    if (!el || el.nodeType !== 1 || !el.isConnected) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style) {
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
      if (Number(style.opacity) === 0) return false;
    }
    const rects = el.getClientRects ? el.getClientRects() : [];
    if (!rects || !rects.length) return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 1 && rect.height >= 1;
  }

  // Rendered AND currently on screen. Correct for "is this element worth recording", wrong for
  // the hover reveal diff — see collectVisibleMatches.
  function isVisibleElement(el) {
    if (!isRenderedElement(el)) return false;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    return rect.bottom >= 0 && rect.right >= 0 && rect.top <= vh && rect.left <= vw;
  }

  function isSignatureActionableNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (["a", "button", "input", "textarea", "select", "summary"].indexOf(tag) >= 0) return true;
    const r = nodeRole(el);
    if (
      [
        "button",
        "link",
        "menuitem",
        "menuitemcheckbox",
        "menuitemradio",
        "option",
        "tab",
        "treeitem",
        "combobox",
        "checkbox",
        "radio",
        "switch",
      ].indexOf(r) >= 0
    ) {
      return true;
    }
    if (el.hasAttribute("aria-haspopup") || el.hasAttribute("aria-expanded")) return true;
    if (el.hasAttribute("onclick")) return true;
    const tabIndex = el.getAttribute("tabindex");
    return tabIndex !== null && tabIndex !== "-1";
  }

  function isOverlayLikeNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    const r = nodeRole(el);
    if (["menu", "menubar", "listbox", "dialog", "tooltip", "tree", "navigation"].indexOf(r) >= 0) return true;
    if (tag === "aside" || tag === "details") return true;
    if (el.hasAttribute("popover") || el.getAttribute("aria-modal") === "true") return true;
    return hasToken(el, /\b(menu|menubar|submenu|dropdown|drop-down|popover|flyout|drawer|sidebar|side-nav|sidenav|overlay|mega-menu)\b/i);
  }

  function hoverTargetKey(el) {
    if (!el || el.nodeType !== 1) return "";
    return [
      el.tagName.toLowerCase(),
      el.id || "",
      nodeRole(el),
      el.getAttribute("aria-label") || "",
      el.getAttribute("name") || "",
      safeText(el, 80),
      buildCssPath(el),
    ].join("|");
  }

  function stableElementSignature(el) {
    if (!el || el.nodeType !== 1) return "";
    return [
      el.tagName.toLowerCase(),
      el.id ? "#" + el.id : "",
      nodeRole(el),
      el.getAttribute("aria-label") || "",
      el.getAttribute("name") || "",
      el.getAttribute("href") || "",
      safeText(el, 60),
      buildCssPath(el),
    ].join("|");
  }

  // Hover-signature collector. Deliberately uses isRenderedElement, NOT isVisibleElement: the
  // signature is diffed before/after a hover to decide whether the hover revealed anything, and
  // a viewport-clipped test makes that diff a function of SCROLL POSITION. Scrolling down brings
  // dozens of actionables on screen, they read as "newly revealed", and the next element the
  // mouse rests on gets recorded as a hover step that reveals nothing. A real reveal toggles
  // display/visibility, which isRenderedElement sees and scrolling cannot fake.
  function collectVisibleMatches(root, selector, predicate, limit) {
    const out = [];
    const seen = new WeakSet();
    const push = (el) => {
      if (!el || el.nodeType !== 1 || seen.has(el) || out.length >= limit) return;
      seen.add(el);
      if (isRenderedElement(el) && (!predicate || predicate(el))) out.push(el);
    };
    const scan = (scanRoot) => {
      if (!scanRoot || out.length >= limit) return;
      if (scanRoot.nodeType === 1 && scanRoot.matches) {
        try {
          if (scanRoot.matches(selector)) push(scanRoot);
        } catch (_err) {
          return;
        }
      }
      if (scanRoot.querySelectorAll) {
        let matches = [];
        try {
          matches = Array.from(scanRoot.querySelectorAll(selector));
        } catch (_err) {
          matches = [];
        }
        for (const el of matches) {
          push(el);
          if (out.length >= limit) break;
        }
        for (const el of matches) {
          if (out.length >= limit) break;
          if (el.shadowRoot) scan(el.shadowRoot);
        }
      }
    };
    scan(root || document);
    return out;
  }

  function signatureLines(elements) {
    const lines = [];
    const seen = new Set();
    for (const el of elements) {
      const sig = stableElementSignature(el);
      if (!sig || seen.has(sig)) continue;
      seen.add(sig);
      lines.push(sig);
    }
    return lines.sort();
  }

  function lineSet(snapshotValue) {
    if (!snapshotValue) return new Set();
    return new Set(String(snapshotValue).split("\n").filter(Boolean));
  }

  function addedLines(beforeValue, afterValue) {
    const before = lineSet(beforeValue);
    return Array.from(lineSet(afterValue)).filter((line) => !before.has(line));
  }

  function controlledHoverRoots(target) {
    const roots = [];
    if (!target || !target.getAttribute) return roots;
    const raw = target.getAttribute("aria-controls") || target.getAttribute("aria-owns") || "";
    for (const id of raw.split(/\s+/).filter(Boolean)) {
      const found = document.getElementById(id);
      if (found) roots.push(found);
    }
    return roots;
  }

  function adjacentHoverRoots(target) {
    const roots = [];
    if (!target || target.nodeType !== 1) return roots;
    roots.push(target);
    for (const controlled of controlledHoverRoots(target)) roots.push(controlled);
    const parent = target.parentElement;
    if (parent) roots.push(parent);
    const grand = parent && parent.parentElement;
    if (grand && (isOverlayLikeNode(grand) || isNavigationRegion(grand))) roots.push(grand);
    if (target.nextElementSibling) roots.push(target.nextElementSibling);
    if (target.previousElementSibling) roots.push(target.previousElementSibling);
    return roots;
  }

  function localActionableSignature(target) {
    if (!target || target.nodeType !== 1) return "";
    const lines = [];
    const seen = new Set();
    for (const root of adjacentHoverRoots(target)) {
      const actionables = collectVisibleMatches(root, hoverActionableSelector, isSignatureActionableNode, hoverLocalLimit);
      for (const line of signatureLines(actionables)) {
        if (seen.has(line)) continue;
        seen.add(line);
        lines.push(line);
      }
      if (lines.length >= hoverLocalLimit) break;
    }
    return lines.sort().slice(0, hoverLocalLimit).join("\n");
  }

  function localOverlaySignature(target) {
    if (!target || target.nodeType !== 1) return "";
    const lines = [];
    const seen = new Set();
    for (const root of adjacentHoverRoots(target)) {
      const overlays = collectVisibleMatches(root, hoverOverlaySelector, isOverlayLikeNode, hoverLocalLimit);
      for (const line of signatureLines(overlays)) {
        if (seen.has(line)) continue;
        seen.add(line);
        lines.push(line);
      }
      if (lines.length >= hoverLocalLimit) break;
    }
    return lines.sort().slice(0, hoverLocalLimit).join("\n");
  }

  function pageActionableSignature() {
    return signatureLines(
      collectVisibleMatches(document, hoverActionableSelector, isSignatureActionableNode, hoverActionableLimit)
    ).join("\n");
  }

  function overlaySignature() {
    const overlays = collectVisibleMatches(document, hoverOverlaySelector, isOverlayLikeNode, hoverOverlayLimit);
    return signatureLines(overlays).join("\n");
  }

  function captureHoverSnapshot(target) {
    return {
      target_key: hoverTargetKey(target),
      aria_expanded: target && target.getAttribute ? target.getAttribute("aria-expanded") || "" : "",
      actionables: pageActionableSignature(),
      overlays: overlaySignature(),
      local_actionables: localActionableSignature(target),
      local_overlays: localOverlaySignature(target),
    };
  }

  function snapshotHasAddedLocalOrGlobal(before, after) {
    return (
      addedLines(before && before.actionables, after && after.actionables).length > 0 ||
      addedLines(before && before.local_actionables, after && after.local_actionables).length > 0 ||
      addedLines(before && before.local_overlays, after && after.local_overlays).length > 0
    );
  }

  function stableSnapshotAddedNearTarget(stableBefore, after, field, localField) {
    if (!stableBefore) return false;
    const added = addedLines(stableBefore[field], after[field]);
    if (!added.length) return false;
    const localAfter = lineSet(after[localField]);
    return added.some((line) => localAfter.has(line));
  }

  function hasMeaningfulHoverChange(before, after, stableBefore) {
    if (!before || !after) return false;
    if (before.aria_expanded !== after.aria_expanded) return true;
    if (addedLines(before.overlays, after.overlays).length > 0) return true;
    if (snapshotHasAddedLocalOrGlobal(before, after)) return true;
    if (stableBefore) {
      if (stableSnapshotAddedNearTarget(stableBefore, after, "actionables", "local_actionables")) return true;
      if (stableSnapshotAddedNearTarget(stableBefore, after, "overlays", "local_overlays")) return true;
    }
    return false;
  }

  function isNavigationRegion(el) {
    let cur = el;
    for (let depth = 0; depth < 8 && cur && cur.nodeType === 1; depth++) {
      const tag = cur.tagName.toLowerCase();
      const r = nodeRole(cur);
      if (["nav", "aside"].indexOf(tag) >= 0) return true;
      if (["navigation", "menu", "menubar", "tablist", "tree", "toolbar"].indexOf(r) >= 0) return true;
      if (hasToken(cur, /\b(nav|navigation|menu|menubar|sidebar|side-nav|sidenav|drawer|tabs?|tree|toolbar)\b/i)) return true;
      if (tag === "body" || tag === "html") break;
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
    }
    return false;
  }

  const HOVER_LEAF_EXCLUDE_TAGS = ["script", "style", "head", "meta", "link", "title", "template", "noscript", "br", "wbr"];

  // A real CSS `:hover` rule (e.g. the-internet.herokuapp.com/hovers' `.figure:hover
  // .figcaption { display: block }`) is applied by the browser as part of hit-testing,
  // before any JS mouseover handler — even a capture-phase one — ever runs. So by the time
  // isHoverCandidateNode() can inspect the DOM, a genuinely CSS-revealed sibling already
  // looks visible; checking "is a sibling hidden right now" can never catch this case. A
  // leaf node (no element children) is instead used as the signal: it's cheap, doesn't
  // depend on timing, and matches the common shape of a real hover-reveal trigger (an
  // avatar/icon/thumbnail) without treating every layout wrapper the mouse passes over as
  // a candidate. The before/after DOM-signature diff in hasMeaningfulHoverChange() (against
  // the pre-hover stable baseline) is what actually decides whether the hover mattered.
  function isHoverFallbackLeaf(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.children && el.children.length > 0) return false;
    return HOVER_LEAF_EXCLUDE_TAGS.indexOf(el.tagName.toLowerCase()) < 0;
  }

  function isHoverCandidateNode(el) {
    if (!el || el.nodeType !== 1 || isEditableNode(el)) return false;
    const tag = el.tagName.toLowerCase();
    const r = nodeRole(el);
    if (["a", "button", "summary"].indexOf(tag) >= 0) return true;
    if (["button", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "treeitem", "option"].indexOf(r) >= 0) {
      return true;
    }
    if (el.hasAttribute("aria-haspopup") || el.hasAttribute("aria-expanded") || el.hasAttribute("aria-controls")) return true;
    if (el.title || el.hasAttribute("data-tooltip") || el.hasAttribute("data-tip") || el.hasAttribute("data-popover")) return true;
    if (hasToken(el, /\b(menu|submenu|dropdown|popover|flyout|drawer|sidebar|side-nav|sidenav|nav-item|tab|toggle)\b/i)) return true;
    if (isNavigationRegion(el) && !!safeText(el, 40)) return true;
    // No semantic hint at all (e.g. a plain <img> revealing a sibling via bare CSS :hover,
    // like the-internet.herokuapp.com/hovers) — fall back to "is this a leaf visual node";
    // the dwell-timer + before/after diff downstream is what actually decides whether the
    // hover mattered, this only decides whether it's worth checking at all.
    return isHoverFallbackLeaf(el);
  }

  function resolveHoverCandidate(el) {
    if (!el || el.nodeType !== 1) return null;
    const meaningful = resolveMeaningfulTarget(el);
    if (meaningful && !isEditableNode(meaningful) && isHoverCandidateNode(meaningful)) return meaningful;
    let cur = el;
    for (let depth = 0; depth < 10 && cur && cur.nodeType === 1; depth++) {
      if (isHoverCandidateNode(cur)) return cur;
      const tag = cur.tagName ? cur.tagName.toLowerCase() : "";
      if (tag === "body" || tag === "html") break;
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
    }
    return null;
  }

  function scheduleHoverBaselineRefresh(delay) {
    if (hoverBaselineTimer) clearTimeout(hoverBaselineTimer);
    hoverBaselineTimer = setTimeout(() => {
      hoverBaselineTimer = null;
      if (!pendingHover) lastStableHoverSnapshot = captureHoverSnapshot(null);
    }, delay == null ? 80 : delay);
  }

  function clearHoverTimer() {
    if (hoverTimer) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
  }

  function shouldRecordHoverTarget(target) {
    if (!target || !target.isConnected || !isVisibleElement(target)) return false;
    const rect = target.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const role = (target.getAttribute("role") || "").toLowerCase();
    const text = safeText(target, 80).toLowerCase();
    if ((role === "status" || role === "progressbar") && /loading|spinner|please wait/.test(text)) return false;
    return true;
  }

  function emitPendingHover(reason) {
    const candidate = pendingHover;
    if (!candidate || candidate.emitted) return false;
    clearHoverTimer();
    const after = captureHoverSnapshot(candidate.target);
    const changed = hasMeaningfulHoverChange(candidate.before, after, candidate.stableBefore);
    candidate.emitted = true;
    pendingHover = null;
    lastStableHoverSnapshot = after;
    if (!changed) {
      scheduleHoverBaselineRefresh(80);
      return false;
    }
    if (!shouldRecordHoverTarget(candidate.target)) {
      scheduleHoverBaselineRefresh(80);
      return false;
    }
    const p = serializeTarget(candidate.target, "hover", null);
    if (reason === "before_click" || reason === "candidate_switch") {
      finalizeState(p);
    } else {
      requestAnimationFrame(() => finalizeState(p));
    }
    return true;
  }

  function startHoverCandidate(candidate) {
    if (!candidate || candidate.nodeType !== 1) return;
    if (pendingHover && pendingHover.target === candidate) return;
    if (pendingHover) emitPendingHover("candidate_switch");
    clearHoverTimer();
    pendingHover = {
      target: candidate,
      before: captureHoverSnapshot(candidate),
      stableBefore: lastStableHoverSnapshot,
      emitted: false,
      startedAt: Date.now(),
    };
    hoverTimer = setTimeout(() => emitPendingHover("dwell"), hoverDwellMs);
  }

  function flushPendingHoverBeforeClick(clickTarget) {
    if (!pendingHover || pendingHover.emitted) return;
    if (pendingHover.target === clickTarget) return;
    emitPendingHover("before_click");
  }

  // The stable baseline is the reference hasMeaningfulHoverChange() diffs against for CSS-only
  // reveals (where `before` is already contaminated — see isHoverFallbackLeaf's comment). It
  // therefore has to describe the SETTLED page.
  //
  // This script is injected at document_start, so a setTimeout(…, 0) here runs while the
  // document is still parsing and captures an essentially EMPTY page. Every actionable the page
  // then renders counts as "added" against it, so the first hover after any page load — on any
  // leaf element the mouse happens to rest on for 400 ms while travelling to the real target —
  // looked like it had revealed the entire page and was recorded as a step. That is where the
  // spurious `hover` steps on static headings came from.
  //
  // Two mechanisms, because neither covers the other's case:
  //
  // 1. Capture at DOMContentLoaded (or now, if the document is already parsed). Deterministic
  //    for a server-rendered page — the reference exists before the mouse can reach anything,
  //    with no dependence on mutation timing.
  // 2. Re-capture whenever nodes are added or removed and the mouse is not mid-hover, for an
  //    app that renders client-side and is still blank at DOMContentLoaded. `pendingHover` is
  //    what makes this safe — scheduleHoverBaselineRefresh() skips the capture while a hover is
  //    being measured, so a reveal can never overwrite the reference it is about to be compared
  //    against. childList only, deliberately: a class/style-driven reveal is an ATTRIBUTE
  //    change, and that is precisely the mutation whose baseline must stay put. Node insertions
  //    (page render, lazy content, route change) are what needs to be absorbed.
  //
  // Nothing captures a baseline while the document is still parsing: a hover that beats
  // DOMContentLoaded leaves it null, which hasMeaningfulHoverChange already handles by skipping
  // the stable comparison. A missing reference is safe; a blank one is not.
  function captureStableHoverBaseline() {
    if (!pendingHover) lastStableHoverSnapshot = captureHoverSnapshot(null);
  }
  if (hoverCaptureEnabled) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", captureStableHoverBaseline, { once: true, capture: true });
    } else {
      setTimeout(captureStableHoverBaseline, 0);
    }
    try {
      new MutationObserver(() => scheduleHoverBaselineRefresh(80))
        .observe(document.documentElement || document, { childList: true, subtree: true });
    } catch (_e) { /* no observer — DOMContentLoaded + the mouseout refresh paths still run */ }

    onDoc(
      "mouseover",
      (ev) => {
        const el = eventTargetFromPath(ev);
        if (!el) return;
        const candidate = resolveHoverCandidate(el);
        if (!candidate) {
          if (pendingHover) emitPendingHover("candidate_switch");
          scheduleHoverBaselineRefresh(80);
          return;
        }
        const related = nodeAsElement(ev.relatedTarget);
        if (related && candidate.contains && candidate.contains(related)) {
          return;
        }
        startHoverCandidate(candidate);
      },
      { capture: true, passive: true }
    );
    onDoc("mouseout", function(ev) {
      if (!pendingHover || pendingHover.emitted) {
        scheduleHoverBaselineRefresh(80);
        return;
      }
      const to = nodeAsElement(ev.relatedTarget);
      if (to && pendingHover.target && pendingHover.target.contains && pendingHover.target.contains(to)) return;
      setTimeout(() => {
        if (!pendingHover || pendingHover.emitted) return;
        emitPendingHover("mouseout");
      }, Math.min(120, hoverDwellMs));
    }, { capture: true, passive: true });
  }

  // Drag / drop — capture source selector on dragstart, emit combined event on drop
  let _dragSrcSelectors = null;
  onDoc(
    "dragstart",
    (ev) => {
      const el = eventTargetFromPath(ev);
      if (!el) return;
      _dragSrcSelectors = { css: buildCssPath(el), xpath: buildXPath(el) };
    },
    true
  );
  onDoc(
    "drop",
    (ev) => {
      const dst = eventTargetFromPath(ev);
      if (!dst || !_dragSrcSelectors) return;
      const val = JSON.stringify({
        src_css:   _dragSrcSelectors.css,
        src_xpath: _dragSrcSelectors.xpath,
        dst_css:   buildCssPath(dst),
        dst_xpath: buildXPath(dst),
      });
      const p = serializeTarget(dst, "drag_drop", val);
      _dragSrcSelectors = null;
      requestAnimationFrame(() => finalizeState(p));
    },
    true
  );

  // Keyboard shortcuts — modifier combos and common non-printable keys
  var _KEY_ALLOWLIST = { Tab: 1, Enter: 1, Escape: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1 };
  onDoc(
    "keydown",
    (ev) => {
      const hasModifier = ev.ctrlKey || ev.metaKey || ev.altKey;
      _pressing = null; // a press that never ended (released outside the page) does not outlast the next key
      // A key pressed while a drawing area has the focus (or nothing else does) acts on the drawing. Tab leaves it.
      const focus = document.activeElement;
      if (_drawingOn && ev.key !== "Tab" && !["Control", "Meta", "Alt", "Shift"].includes(ev.key)
          && (!focus || (focus.contains(_drawingOn) && !_isTextBox(focus)))) {
        if (!_drawingKeysSaid) {
          _drawingKeysSaid = true;
          _emitUnsupported(_drawingOn, { kind: "canvas_key" });
        }
        return;
      }
      if (ev.key === "Enter" && !hasModifier) _lastEnterAt = Date.now();
      if (!hasModifier && !_KEY_ALLOWLIST[ev.key]) return;
      if (ev.key === "Control" || ev.key === "Meta" || ev.key === "Alt" || ev.key === "Shift") return;
      const val = JSON.stringify({
        key: ev.key,
        code: ev.code,
        modifiers: { ctrl: ev.ctrlKey, shift: ev.shiftKey, alt: ev.altKey, meta: ev.metaKey },
      });
      const el = document.activeElement || document.body;
      // Arrows, Enter and Escape on a native list only move through its options; the pick they make is recorded by
      // "change". Replayed, an arrow would move the choice again.
      if (!hasModifier && ev.key !== "Tab" && el.tagName && el.tagName.toLowerCase() === "select") return;
      flushPendingInput();
      // As at a press: a value set in the box with no typing events is sent before the key acts on it.
      const box = activeEditableTarget();
      if (box && lastEditableValueByElement.has(box) && _engagedByPerson.has(box)) emitEditableChange(box, false);
      _lastAct = box && _editsText(ev) ? box : "key"; // Ctrl+V is recorded as a key, and still edits its box
      const p = serializeTarget(el, "keyboard_shortcut", val);
      // An Enter while a list of options is open may pick one (build_follow.py::_enter_picks_suggestion); read before the page reacts.
      if (ev.key === "Enter" && !hasModifier && ((el.getAttribute && el.getAttribute("aria-expanded") === "true")
          || Array.from(document.querySelectorAll('[role="option"]')).some(isVisibleElement))) p.options_open = true;
      requestAnimationFrame(() => finalizeState(p));
    },
    true
  );

  // Initial installation — must run after all onDoc(...) registrations above.
  installDocumentListeners();

  // Flush pending typed input and hover before the frame unloads (e.g., form submit in iframe).
  // A download link (or a navigation that is cancelled) fires beforeunload but keeps this document. So the window
  // flag is lowered only when the document really goes (pagehide): lowered here, the pump found the page "without a
  // bridge" and installed a second one beside this one, and every later action on the page was recorded twice (WF-5).
  // The watch cut below is lifted again by the person's next touch on this page, which proves the page stayed.
  let _leaving = false;
  function _stayed(ev) {
    if (ev.isTrusted && _leaving) { _leaving = false; _cutAll = false; }
  }
  window.addEventListener("pointerdown", _stayed, true);
  window.addEventListener("keydown", _stayed, true);
  window.addEventListener("pagehide", function () { window.__SKILL_BRIDGE_V1__ = false; }, true);
  // Back from the back-forward cache: this bridge is alive again, so no second one may be installed.
  window.addEventListener("pageshow", function (ev) { if (ev.persisted) window.__SKILL_BRIDGE_V1__ = true; }, true);
  // window.open() starts a popup on a blank page whose window the real page then reuses without running this script
  // again. The listeners were on the blank page's document, so nothing done in the popup was recorded. These window
  // listeners survive the swap and attach them to the new document, at the latest on the person's first touch.
  function _newDocument() {
    if (document.__SKILL_BRIDGE_DOC_V1__) return;
    window.__SKILL_BRIDGE_V1__ = true;
    installDocumentListeners();
  }
  for (const type of ["DOMContentLoaded", "pageshow", "pointerdown", "keydown"]) {
    window.addEventListener(type, _newDocument, true);
  }
  window.addEventListener("beforeunload", function () {
    _leaving = true;
    flushPendingInput();
    if (hoverTimer) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    // Steps have already left the page; just end any watch so its amendment goes out before the page dies.
    _cutAll = true;
    _sendDocCopy();
  }, true);

  // The page as it is left, for the steps taken on it (BUILD-99). The recorder copies the page when it reads a step,
  // which after a link or a sent form is often the next page already, so those steps' uniqueness checks ran blind.
  // Its words go too: they tell which words on the next page are new (BUILD-95). Top page only, like the recorder's
  // own copy; built the way Playwright's page.content() builds it, so an unchanged page hashes the same.
  function _sendDocCopy() {
    if (window !== window.top || !_seq) return;
    try {
      const doctype = document.doctype ? new XMLSerializer().serializeToString(document.doctype) : "";
      const html = doctype + (document.documentElement ? document.documentElement.outerHTML : "");
      report({ _doc_copy: { doc_id: DOC_ID, html, ms: Date.now(), results: resultSignature().split("\n").filter(Boolean) } });
    } catch (_e) {}
  }

  // What this page says once it has settled, for the step that sent the tab here: a result such as "Thank you for
  // your order!" is on the next page, which the step's own page never saw (BUILD-95). The recorder keeps only the
  // words the page left did not show, and only on the step whose landing is this page.
  if (window === window.top) {
    const _arrive = () => _waitForDomSettle(500, 4000).then(() => {
      try { report({ _arrival: { doc_id: DOC_ID, url: location.href, results: resultSignature().split("\n").filter(Boolean) } }); } catch (_e) {}
    });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", _arrive, { once: true });
    else _arrive();
  }

  // Stop asks every frame to hand over what it holds. Cuts open watches (their amendment goes out within one
  // watch tick), sends any typing still waiting on its debounce, and tells Python how many steps this bridge
  // has issued and how many watches are still open, so it can wait until it has them all.
  function _state() { return { bridge: _bridgeId, last_seq: _seq, open: _openWatches }; }
  window.__skillState = _state;
  window.__skillFlush = function () {
    _cutAll = true;
    _leaving = false;
    try {
      flushPendingInput();
      emitPendingHover("flush");
    } catch (_e) {}
    return _state();
  };
})();
