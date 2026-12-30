"use strict";
// Reading lists and tables: enumerate rows, split list inputs, read table rows.

const pageScripts = require("../page_scripts");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");

// EXEC-38 — the inverse of entityRoots: given a for_each step's row spec, list every row
// matching the container selector (top-level page only — no iframe scoping in this first cut)
// and derive each row's own full text as its identifier. entityRoots later re-locates that exact
// row by that whole text (pageScripts.rowsHoldingWholeValue), so using the row's own full text as its own
// identifier is self-consistent by construction — it always matches itself, and if two rows
// happen to share identical text, entityRoots's existing "exactly one match" gate fails that
// iteration closed rather than guessing, which is the correct non-guessing behavior, not a bug
// to work around here.
//
// Snapshot semantics: call this ONCE, up front — the for_each executor never re-enumerates
// mid-loop. Re-enumerating over a list that mutates as you act on it (a row you just processed
// disappears from a queue view) is how a batch silently skips or double-processes rows.
async function enumerateRows(page, spec, cap) {
  const containerSelector = String((spec && spec.container_selector) || "").trim();
  if (!containerSelector) return [];
  let all = [];
  try {
    all = await page.locator(containerSelector).all();
  } catch (_) {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const row of all) {
    if (out.length >= cap) break;
    let text = "";
    try {
      const t = await evalOn(row, pageScripts.elementText);
      text = t === EVAL_TIMED_OUT ? "" : String(t || "").trim();
    } catch (_) {
      text = "";
    }
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

// EXEC-38 items-source sibling to enumerateRows: a for_each driven by a runtime input
// (`items: "<input_name>"`) instead of a DOM container. `raw` is the named input's current
// value — a comma-separated string (the only shape a plain `text` input can carry) or, for a
// caller that already has one, an array. Trim/drop-empty/de-dup/cap mirror enumerateRows
// exactly, so both sources behave identically to the loop executor and its telemetry.
function splitListInput(raw, cap) {
  let items;
  if (Array.isArray(raw)) {
    items = raw.map((v) => String(v));
  } else if (typeof raw === "string") {
    items = raw.split(",");
  } else {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (out.length >= cap) break;
    const text = item.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

// A rows loop's table: an array of objects (or its JSON text, which is how a form or a schedule hands it over), each
// holding a text value for every declared column. Unlike a list, nothing is dropped or merged: a row the caller wrote
// is a row that runs. A table that is not that shape throws a plain sentence naming the first problem, never a row
// that quietly runs with a blank (an empty {{row.to}} is how a message goes to nobody).
const COLUMN_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_]*$/;
function readTableRows(raw, columns, cap) {
  if (!Array.isArray(columns) || !columns.length || !columns.every((c) => typeof c === "string" && COLUMN_NAME_RE.test(c))
      || new Set(columns).size !== columns.length) {
    throw new Error("This loop's table has no valid column names, so it was not run. Edit the loop's columns.");
  }
  let table = raw;
  if (typeof table === "string") {
    if (!table.trim()) return [];
    try { table = JSON.parse(table); } catch (_) { throw new Error("The table of values for this loop is not a list of rows. Give one row per line, each with its columns."); }
  }
  if (table === undefined || table === null) return [];
  if (!Array.isArray(table)) throw new Error("The table of values for this loop is not a list of rows. Give one row per line, each with its columns.");
  const out = [];
  for (let n = 0; n < table.length; n++) {
    if (out.length >= cap) break;
    const row = table[n];
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`Row ${n + 1} of the table is not a set of values by column (${columns.join(", ")}).`);
    const clean = {};
    for (const c of columns) {
      const v = row[c];
      if (v === undefined || v === null || typeof v === "object" || String(v).trim() === "") {
        throw new Error(`Row ${n + 1} of the table has no value for "${c}", so the loop was not run.`);
      }
      clean[c] = String(v).trim();
    }
    out.push(clean);
  }
  return out;
}

module.exports = { enumerateRows, splitListInput, readTableRows };
