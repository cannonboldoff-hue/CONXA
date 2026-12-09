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
