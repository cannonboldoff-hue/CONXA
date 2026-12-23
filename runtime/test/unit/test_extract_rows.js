"use strict";
// An extract step that reads a whole table or list (extract.shape "rows"): readRows runs in the page, readExtractRows
// turns what it found into { column: text } objects. A tiny hand-built DOM stands in for the page.
const test = require("node:test");
const assert = require("node:assert");

const { readRows } = require("../../app/page_scripts");
const { readExtractRows } = require("../../app/handlers");

function el(tag, kids = [], cls = "") {
  const node = { tagName: tag, className: cls, children: [], nodeType: 1 };
  const own = typeof kids === "string" ? kids : "";
  for (const k of Array.isArray(kids) ? kids : []) node.children.push(k);
  Object.defineProperty(node, "innerText", { get: () => (own || node.children.map((c) => c.innerText).join(" ")) });
  node.querySelectorAll = (sel) => {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (sel === "*" || sel.split(",").some((s) => s.trim().toUpperCase() === c.tagName)) out.push(c); walk(c); } };
    walk(node);
    return out;
  };
  node.querySelector = (sel) => node.querySelectorAll(sel)[0] || null;
  return node;
}
const cell = (tag, text) => el(tag, text);
const loc = (node) => ({ evaluate: async (fn, arg) => fn(node, arg) });

test("a table gives one object per row, named by its header", async () => {
  const table = el("TABLE", [
    el("TR", [cell("TH", "Day"), cell("TH", "High")]),
    el("TR", [cell("TD", "Mon"), cell("TD", "54")]),
    el("TR", [cell("TD", "Tue"), cell("TD", "51")]),
  ]);
  assert.deepStrictEqual(await readExtractRows(loc(table), {}), [{ Day: "Mon", High: "54" }, { Day: "Tue", High: "51" }]);
});

test("a list gives one row per item and its text blocks as columns", async () => {
  const item = (name, stars) => el("LI", [el("DIV", [cell("A", name), cell("SPAN", stars)])]);
  const ul = el("UL", [item("markdown-it/markdown-it", "18k"), item("commonmark/cmark", "1.6k"), item("a/b", "9")]);
  assert.deepStrictEqual(await readExtractRows(loc(ul), {}), [
    { "Column 1": "markdown-it/markdown-it", "Column 2": "18k" },
    { "Column 1": "commonmark/cmark", "Column 2": "1.6k" },
    { "Column 1": "a/b", "Column 2": "9" },
  ]);
});

test("max_rows caps the rows, and a table with no rows fails instead of returning nothing", async () => {
  const rows = Array.from({ length: 5 }, (_, i) => el("TR", [cell("TD", String(i))]));
  const got = await readExtractRows(loc(el("TABLE", rows)), { max_rows: 2 });
  assert.deepStrictEqual(got, [{ Item: "0" }, { Item: "1" }]);
  await assert.rejects(() => readExtractRows(loc(el("TABLE", [])), {}), (e) => e.emptyValue === true && e.badInput === true);
});

test("readRows reports the total so a cap is visible", () => {
  const rows = Array.from({ length: 4 }, (_, i) => el("TR", [cell("TD", String(i))]));
  const got = readRows(el("TABLE", rows), 3);
  assert.strictEqual(got.rows.length, 3);
  assert.strictEqual(got.total, 4);
});

test("a read pointed at a heading (below_heading) takes the nearest table or list after it", async () => {
  const table = el("TABLE", [el("TR", [cell("TH", "Day"), cell("TH", "High")]), el("TR", [cell("TD", "Mon"), cell("TD", "54")])]);
  const heading = el("H2", "Extended Forecast for");
  const section = el("DIV", [heading, el("P", "note"), table]);
  const link = (nodes) => nodes.forEach((n, i) => { n.nextElementSibling = nodes[i + 1] || null; });
  link([heading, section.children[1], table]);
  heading.parentElement = section; section.parentElement = null; section.nextElementSibling = null;
  assert.deepStrictEqual(await readExtractRows(loc(heading), { below_heading: true }), [{ Day: "Mon", High: "54" }]);
  // Without the flag the heading holds no rows at all: the same clear failure as before.
  await assert.rejects(() => readExtractRows(loc(heading), {}), (e) => e.emptyValue === true);
  // Nothing after it: still the clear failure, never an empty output.
  const alone = el("H2", "Nothing below");
  alone.nextElementSibling = null; alone.parentElement = null;
  await assert.rejects(() => readExtractRows(loc(alone), { below_heading: true }), (e) => e.emptyValue === true);
});

test("a read of one item of a repeated list (whole_list) reads the whole list from that item (BUG-04)", async () => {
  const item = (name, stars) => el("DIV", [el("DIV", [cell("A", name), cell("SPAN", stars)])], "result");
  const rows = [item("markdown-it/markdown-it", "18k"), item("commonmark/cmark", "1.6k"), item("a/b", "9")];
  const list = el("DIV", rows);
  list.parentElement = null;
  for (const r of rows) { r.parentElement = list; r.children[0].parentElement = r; r.children[0].children.forEach((c) => { c.parentElement = r.children[0]; }); }
  const link = rows[0].children[0].children[0];
  const got = await readExtractRows(loc(link), { whole_list: true });
  assert.strictEqual(got.length, 3);
  assert.deepStrictEqual(got[1], { "Column 1": "commonmark/cmark", "Column 2": "1.6k" });
  // Fewer than three look-alikes is not a list: the clear failure, never one stray row.
  const two = el("DIV", rows.slice(0, 2)); two.parentElement = null;
  for (const r of rows.slice(0, 2)) r.parentElement = two;
  await assert.rejects(() => readExtractRows(loc(link), { whole_list: true }), (e) => e.emptyValue === true);
});

test("a whole_list read pointed at a page container that is not a list item fails, never returns its children as rows (EZ-49)", async () => {
  const books = el("UL", [el("LI", "Dracula by Bram Stoker"), el("LI", "Dracula Untold")]);
  const filters = el("DIV", [cell("A", "Language"), cell("A", "Author")]);
  const page = el("DIV", [books, filters]);
  for (const c of page.children) c.parentElement = page;
  page.parentElement = el("DIV", [page]);
  page.parentElement.parentElement = null;
  await assert.rejects(() => readExtractRows(loc(page), { whole_list: true }), (e) => e.emptyValue === true);
});

// BUG-49: a site that highlights the searched word inside a name must not lose the rest of the name
test("a highlighted name is read whole, and buttons are not columns (BUG-49)", async () => {
  const text = (t) => ({ nodeType: 3, textContent: t });
  const mixed = (tag, nodes) => ({ tagName: tag, className: "", children: nodes.filter((x) => x.nodeType === 1), nodeType: 1, childNodes: nodes,
    innerText: nodes.map((x) => (x.nodeType === 3 ? x.textContent : x.innerText)).join(""), querySelector: () => null, querySelectorAll: () => [] });
  const item = (word, tail, stars) => el("LI", [el("H3", [el("DIV", [mixed("A", [el("EM", word), text(tail), el("EM", word)])])]),
    el("SPAN", stars), el("BUTTON", [cell("SPAN", "Star")])]);
  const ul = el("UL", [item("markdown", "-it/", "18k"), item("python", "/", "62k")]);
  assert.deepStrictEqual(await readExtractRows(loc(ul), {}), [
    { "Column 1": "markdown-it/markdown", "Column 2": "18k" },
    { "Column 1": "python/python", "Column 2": "62k" },
  ]);
});

// EZ-53: a link drawn as a button is a column only when the person pressed that kind of button while picking the list
test("link-buttons are read only for the button class the person marked (EZ-53)", async () => {
  const book = (title, label, cls) => el("LI", [el("DIV", [cell("A", title), cell("SPAN", "Bram Stoker"), el("A", label, cls)])]);
  const books = el("UL", [book("Dracula", "Borrow", "cta-btn cta-btn--available"), book("Carmilla", "Read", "cta-btn cta-btn--read"), book("Emma", "Preview", "cta-btn cta-btn--preview")]);
  const repo = (name, stars) => el("LI", [el("DIV", [cell("A", name), cell("SPAN", stars), el("A", "Sponsor", "btn btn-sm"), el("BUTTON", [cell("SPAN", "Star")])])]);
  const repos = el("UL", [repo("a/b", "9"), repo("c/d", "7")]);
  // Today's behaviour: no marked class, no button column.
  assert.deepStrictEqual((await readExtractRows(loc(books), {}))[0], { "Column 1": "Dracula", "Column 2": "Bram Stoker" });
  // Marked "cta-btn": every Read / Borrow / Preview is a column, whatever its other classes.
  const got = await readExtractRows(loc(books), { button_classes: ["cta-btn"] });
  assert.deepStrictEqual(got.map((r) => r["Column 3"]), ["Borrow", "Read", "Preview"]);
  // A list captured with a different marked class, or none, never gains Sponsor or Star.
  for (const spec of [{}, { button_classes: ["cta-btn"] }, { button_classes: [] }]) {
    assert.deepStrictEqual((await readExtractRows(loc(repos), spec))[0], { "Column 1": "a/b", "Column 2": "9" });
  }
  // The person marking GitHub's own button class is their choice: those links come back, a real <button> never does.
  assert.deepStrictEqual((await readExtractRows(loc(repos), { button_classes: ["btn"] }))[0], { "Column 1": "a/b", "Column 2": "9", "Column 3": "Sponsor" });
  // The mark rides along with the other ways of pointing a read.
  const rows = [book("A", "Borrow", "cta-btn"), book("B", "Read", "cta-btn"), book("C", "Read", "cta-btn")];
  const list = el("DIV", rows); list.parentElement = null;
  for (const r of rows) { r.parentElement = list; r.children[0].parentElement = r; r.children[0].children.forEach((c) => { c.parentElement = r.children[0]; }); }
  const via = await readExtractRows(loc(rows[0].children[0].children[0]), { whole_list: true, button_classes: ["cta-btn"] });
  assert.deepStrictEqual(via.map((r) => r["Column 3"]), ["Borrow", "Read", "Read"]);
});

// BUG-20: a cell is read by its column header inside the one row that shows the typed name
const cellEl = (text) => ({ innerText: text, children: [] });
const rowEl = (...cells) => ({ children: cells.map(cellEl) });
const head = { children: ["Last Name", "First Name", "Email"].map(cellEl) };
const sortedTable = (rows) => {
  const t = { querySelector: (q) => (q === "thead tr" ? head : null) };
  rows.forEach((r) => { r.closest = () => t; });
  return rows;
};
// A page whose row list answers "which rows hold this whole value" by comparing each row's first cell.
const tablePage = (rows) => {
  let marked = null; // the one hit, looked up again by the mark the page script was given
  const all = {
    count: async () => rows.length,
    evaluateAll: async (_fn, { text }) => {
      const at = rows.map((r, i) => (r.children.some((c) => c.innerText === text) ? i : -1)).filter((i) => i >= 0);
      marked = rows[at[0]];
      return at;
    },
  };
  const row = { count: async () => 1, evaluateAll: async () => [0], evaluate: async (fn, arg) => fn(marked, arg) };
  return { locator: (sel) => (sel.startsWith("[data-conxa-pin") ? row : all) };
};
const readStep = (name, column) => ({
  type: "extract", output_name: "email", extract: { source: "text", column },
  entity_binding: { container_selector: "tbody tr", identifier: "{{row_name}}", source: "input" },
  identity_bundle: { frame_chain: [] },
});

test("a cell is read by its column header in the row that shows the name, even when the table is re-sorted", async () => {
  const { cellByColumn } = require("../../app/page_scripts");
  const { HANDLERS } = require("../../app/handlers");
  const [smith, bach] = sortedTable([rowEl("Smith", "John", "jsmith@x.com"), rowEl("Bach", "Frank", "fbach@yahoo.com")]);
  assert.strictEqual(cellByColumn(bach, "email"), "fbach@yahoo.com");
  assert.strictEqual(cellByColumn(bach, "Phone"), null);   // no such column: nothing is guessed
  for (const order of [[smith, bach], [bach, smith]]) {
    const inputs = { row_name: "Bach" };
    await HANDLERS.extract(tablePage(order), readStep("email", "Email"), inputs);
    assert.strictEqual(inputs.email, "fbach@yahoo.com");
  }
  // No row shows the name, or two do: the run stops instead of reading someone else's cell.
  await assert.rejects(() => HANDLERS.extract(tablePage([smith, bach]), readStep("email", "Email"), { row_name: "Nobody" }), /No row shows "Nobody"/);
  const twin = sortedTable([rowEl("Bach", "A", "a@x.com"), rowEl("Bach", "B", "b@x.com")]);
  await assert.rejects(() => HANDLERS.extract(tablePage(twin), readStep("email", "Email"), { row_name: "Bach" }), /More than one row/);
  await assert.rejects(() => HANDLERS.extract(tablePage([smith, bach]), readStep("phone", "Phone"), { row_name: "Bach" }), /cell is missing/);
});

// EZ-51: a page that stripes its rows (row-odd / row-even) is one list; both stripes are read
test("rows that alternate an odd and an even class are all read (EZ-51)", async () => {
  const row = (label, text, odd) => el("DIV", [cell("DIV", label), cell("DIV", text)], `row ${odd ? "row-odd" : "row-even"} row-forecast`);
  const periods = ["Overnight", "Wednesday", "Wednesday Night", "Thursday"].map((p, i) => row(p, "Cloudy " + i, i % 2 === 0));
  const body = el("DIV", periods);
  const got = await readExtractRows(loc(body), {});
  assert.deepStrictEqual(got.map((r) => r["Column 1"]), ["Overnight", "Wednesday", "Wednesday Night", "Thursday"]);
  // A different kind of child (a note under the list) is still left out.
  body.children.push(el("P", "Updated 5 pm", "note"));
  assert.strictEqual((await readExtractRows(loc(body), {})).length, 4);
});

test("a whole_list read finds the list when its items alternate two classes (EZ-51)", async () => {
  const item = (name, cls) => el("DIV", [el("DIV", [cell("A", name), cell("SPAN", "x")])], cls);
  const rows = [item("a", "result odd"), item("b", "result even"), item("c", "result odd"), item("d", "result even")];
  const list = el("DIV", rows);
  list.parentElement = null;
  for (const r of rows) { r.parentElement = list; r.children[0].parentElement = r; r.children[0].children.forEach((c) => { c.parentElement = r.children[0]; }); }
  const got = await readExtractRows(loc(rows[0].children[0].children[0]), { whole_list: true });
  assert.strictEqual(got.length, 4);
});
