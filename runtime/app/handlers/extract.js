"use strict";
// Reading a value or rows off the page.

const pageScripts = require("../page_scripts");
const { interpolate } = require("../interpolate");
const { evalOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { SECONDARY_ACTION_TIMEOUT_MS } = require("../run_config");
const { asObject, asArray, looksNumeric } = require("../step_utils");
const { resolveStep, entityRoots } = require("../resolution");
const { runLocatorStep } = require("../page/locators");
const { HANDLERS } = require("./table");
const { noteShortRead, readOnlyTitle } = require("./run_notes");

Object.assign(HANDLERS, {
  // Read one value off the page into a named output. The target comes from the recording, like any
  // click: the same identity bundle, the same resolution walk, the same recovery cascade. Nothing
  // is clicked; the value is written to `inputs[output_name]`, where later steps read it as
  // {{output_name}} and the run reports it back to the caller.
  extract: async (page, step, inputs, ctx) => {
    const name = String(step.output_name || "").trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) {
      throw Object.assign(new Error(`This extract step has no valid output name ("${name}").`), { badInput: true });
    }
    const spec = asObject(step.extract);
    // "The whole list" (BUG-04): the one item recorded is not looked for, its list is, by the rows' own selector. Only on
    // the page itself; a list inside a frame keeps the ordinary path.
    if (spec.shape === "rows" && spec.whole_list === true && spec.rows_selector && !asArray(asObject(step.identity_bundle).frame_chain).length) {
      inputs[name] = await readExtractRows(page.locator(String(spec.rows_selector)).first(), spec);
      noteShortRead(ctx, spec, inputs[name]);
      return;
    }
    // "This column of the row that shows the typed name" (BUG-20): the row is found by its words, exactly one, and the
    // cell is the one under the column's header, so a re-sorted table still gives the right cell. Page only: a table
    // inside a frame keeps the ordinary path.
    if (spec.column && asObject(step.entity_binding).identifier && !asArray(asObject(step.identity_bundle).frame_chain).length) {
      inputs[name] = await readRowCell(page, step, inputs, String(spec.column));
      return;
    }
    let readFrom = null;
    try {
      await runLocatorStep(page, step, inputs, async locator => {
        readFrom = locator.first();
        inputs[name] = await readExtract(readFrom, asObject(step.extract), inputs);
      });
    } catch (err) {
      // An empty element has no size, so it never counts as visible and the wait ran out ("didn't respond in time").
      // If the one element the recording points at is there and holds nothing, say that instead (BUILD-107 (3)).
      // Its value is never used: an element that could not be seen is not read.
      if (err && !err.badInput && !err.ambiguous && !step._explicit_selector) {
        const loc = await resolveStep(page, step, inputs).catch(() => null);
        if (loc) {
          let empty = null;
          await readExtract(loc.first(), asObject(step.extract), inputs).catch((e) => { if (e && e.emptyValue) empty = e; });
          if (empty) throw empty;
        }
      }
      throw err;
    }
    noteShortRead(ctx, asObject(step.extract), inputs[name]);
    // A run that gets the title's own words back read nothing under it, and must not say "finished" (BUG-03).
    // A heading with nothing under it (a page that has only the heading) is the whole answer, so it is a result (BUG-31).
    if (readOnlyTitle(step, name, inputs[name])
      && !(readFrom && await evalOn(readFrom, pageScripts.hasContentUnder, undefined, 800).then((under) => under === false, () => false))) {
      const title = String(inputs[name]);
      delete inputs[name];
      throw Object.assign(new Error(`This step only read the title "${title}", not what is under it.`), { badInput: true });
    }
  },
});

// What an extract step reads. `source`: text (visible text, the default), value (an input's value) or
// attribute (named by `attribute`). `pattern`, if given, keeps the first capture group (or the whole
// match) of the first match; no match is a clear, non-retryable failure rather than an empty output,
// because an agent acting on "" would be acting on nothing.

// A whole table or list (spec.shape "rows"): an array of { column: text } objects, at most spec.max_rows of them.
// No rows at all is the same clear failure as an empty value, never an empty output.
async function readExtractRows(loc, spec) {
  const max = Math.min(Math.max(parseInt(spec.max_rows, 10) || 50, 1), 500);
  const base = spec.below_heading === true ? { max, after: true } : spec.whole_list === true ? { max, container: true } : max;
  const buttons = Array.isArray(spec.button_classes) ? spec.button_classes.filter((t) => typeof t === "string" && t).slice(0, 4) : [];
  const arg = buttons.length ? { ...(typeof base === "object" ? base : { max: base }), buttons } : base;
  const got = await evalOn(loc, pageScripts.readRows, arg, SECONDARY_ACTION_TIMEOUT_MS);
  if (got === EVAL_TIMED_OUT || !got || !Array.isArray(got.rows) || !got.rows.length) {
    throw Object.assign(new Error("The table or list was found but it holds no rows to extract."), { badInput: true, emptyValue: true });
  }
  const width = Math.max(...got.rows.map((r) => r.length));
  const names = Array.from({ length: width }, (_, i) => (got.header && got.header[i]) || (width === 1 ? "Item" : `Column ${i + 1}`));
  return got.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] === undefined ? "" : r[i]])));
}

async function readRowCell(page, step, inputs, column) {
  const roots = await entityRoots([page], step, inputs);
  if (roots.length !== 1) {
    const wanted = interpolate(String(asObject(step.entity_binding).identifier), inputs).trim();
    throw Object.assign(new Error(roots.several
      ? `More than one row shows "${wanted}", so it is not clear which one to read.`
      : `No row shows "${wanted}" on the page.`), { badInput: true, emptyValue: !roots.several });
  }
  if (roots[0].stillThere && !(await roots[0].stillThere())) {
    throw Object.assign(new Error("The row changed before it could be read"), { resolveMiss: true });
  }
  const got = await evalOn(roots[0], pageScripts.cellByColumn, column, SECONDARY_ACTION_TIMEOUT_MS);
  if (got === EVAL_TIMED_OUT || got == null || got === "") {
    throw Object.assign(new Error(`The row was found but its "${column}" cell is missing or empty.`), { badInput: true, emptyValue: true });
  }
  return got;
}

const readExtract = (loc, spec, inputs) => (spec.shape === "rows" ? readExtractRows(loc, spec) : readExtractValue(loc, spec, inputs));

async function readExtractValue(loc, spec, inputs = {}) {
  const source = String(spec.source || "text").toLowerCase();
  let raw;
  if (source === "value") raw = await loc.inputValue({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
  else if (source === "attribute") raw = await loc.getAttribute(String(spec.attribute || ""), { timeout: SECONDARY_ACTION_TIMEOUT_MS });
  else raw = await loc.innerText({ timeout: SECONDARY_ACTION_TIMEOUT_MS });
  let value = raw == null ? "" : String(raw).replace(/\s+/g, " ").trim();
  if (spec.pattern) {
    let re;
    try { re = new RegExp(interpolate(String(spec.pattern), inputs)); }
    catch (_) { throw Object.assign(new Error(`The extract pattern is not a valid expression: ${spec.pattern}`), { badInput: true }); }
    const m = re.exec(value);
    if (!m) throw Object.assign(new Error(`The value found ("${value.slice(0, 60)}") does not match the expected pattern ${spec.pattern}.`), { badInput: true });
    value = m[1] !== undefined ? m[1] : m[0];
  }
  if (value === "") throw Object.assign(new Error("The element was found but it holds no value to extract."), { badInput: true, emptyValue: true });
  // The recording read a number here; words instead mean this is not the same line (BUG-014).
  if (spec.expect === "number" && !looksNumeric(value)) {
    throw Object.assign(new Error(`The value found ("${value.slice(0, 60)}") is not a number, as it was when recorded.`), { badInput: true });
  }
  return value;
}

module.exports = { readExtractRows, readExtractValue };
