"use strict";
// In-page: reading values, rows, captions and option labels.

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

// How many lists the rows sit in (distinct parents). A row bound by its place ("always the first result") is taken only
// from a selector that is exactly one list on the page: two lists would make "the first" a guess.
function rowListCount(rows) {
  var parents = [];
  for (var r = 0; r < rows.length && r < 2000; r++) {
    if (parents.indexOf(rows[r].parentElement) === -1) parents.push(rows[r].parentElement);
  }
  return parents.length;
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

module.exports = {
  rowSpotFacts,
  rowHeading,
  selectOptionLabels,
  rowsHoldingWholeValue,
  rowsContainingValue,
  rowsReading,
  rowListCount,
  elementsCaptioned,
  readFieldValue,
  readRows,
  cellByColumn,
};
