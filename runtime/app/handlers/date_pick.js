"use strict";
// Setting a date through a calendar or date field.

const pageScripts = require("../page_scripts");
const { typedText } = require("../interpolate");
const { evalOn, countOn, EVAL_TIMED_OUT } = require("../page/page_eval");
const { ACTION_TIMEOUT_MS, SECONDARY_ACTION_TIMEOUT_MS } = require("../run_config");
const { asObject } = require("../step_utils");
const { rootCandidates, gateLocator } = require("../resolution");
const {
  parseDateInput,
  formatForDisplay,
  monthDelta,
  parseHeader,
  headerMatches,
  datePickerProbe,
  machineCellSelector,
  dayNumberSelector,
  monthLabel,
  dateFromOffset,
  MAX_NAV_CLICKS,
} = require("../page/date_picker");
const { markMayHaveActed, runLocatorStep } = require("../page/locators");
const { HANDLERS } = require("./table");

// --- date_pick adapter: the Playwright-touching half of date_picker.js's pure math -----------
// See CLAUDE.md's date-picker plan. Typed-first (works for native <input type=date> and most
// custom widgets outright); grid fallback only for a compiled custom-calendar step
// (handler_hints.control_kind === "date_picker") whose typed attempt didn't stick.

function _pad2(n) {
  return String(n).padStart(2, "0");
}

function _isoFor(parsed) {
  const datePart = `${parsed.year}-${_pad2(parsed.month)}-${_pad2(parsed.day)}`;
  return parsed.hour != null ? `${datePart}T${_pad2(parsed.hour)}:${_pad2(parsed.minute)}` : datePart;
}

// Mirrors assertions.js's own value_equals tolerance (normalized-exact, else "field contains
// expected"). This IS the post-condition for a native/anchored-field date_pick — there is no
// compile-time value_equals assertion behind it (date_picker.py never emits one; a literal
// recorded date would fail VERIFY for every caller-supplied date other than the one recorded),
// so a false result here must fail the step, not just steer the typed-vs-grid decision.
//
// trustIsoEquality defaults true for native <input type=date>, where fill()'s value IS raw ISO
// — a real signal the browser accepted it. For a custom widget (isCustomPicker at the call site)
// with no compiled display_format, raw ISO text landing back in the field proves nothing: it's
// just our own literal fill() echoed unparsed, not evidence the widget registered that date (see
// date_pick.js's date_pick handler for the jQuery-UI-shaped case this was found against — a plain
// text field that happily holds any string typed into it). Callers for that case pass false so an
// unverifiable typed attempt correctly falls through to the grid strategy instead of a false pass.
function _dateValueMatches(actual, parsed, displayFormat, { trustIsoEquality = true } = {}) {
  const normalized = String(actual || "").trim().toLowerCase();
  if (!normalized) return false;
  if (trustIsoEquality && normalized === _isoFor(parsed).toLowerCase()) return true;
  const formatted = formatForDisplay(parsed, displayFormat || "");
  if (!formatted) return false;
  const normFormatted = formatted.toLowerCase();
  return normalized === normFormatted || normalized.includes(normFormatted);
}

// Every other handler acts through withLocator, which gates via gateLocator() before touching
// the page (visible -> RAF-stable -> enabled). The calendar-grid driver below acts directly on
// root.locator(...) instead, since it isn't walking the identity-bundle resolution path — but
// jQuery UI (and calendar widgets generally) fully replace the header+day-grid DOM on every nav
// click, so an un-gated click can race that replace. Reuse the same gate here rather than
// inventing a second stability mechanism.
async function _gatedClick(locator, step, timeout) {
  await gateLocator(locator, step).catch(() => {});
  await locator.click({ timeout });
}

// The one cell for the asked day, or a refusal. A day number also fits the neighbouring months' days, so with the month
// known the cell must sit in that month's own block: the smallest part of the calendar around the heading (or the whole
// grid, when lists set the month) that holds a 15, the number no neighbouring month ever lends. With the month not known,
// only a number shown once is taken.
async function _dayCell(root, cellScope, hints, day, monthProven) {
  const refuse = (why) => new Error(`${why}, so no day was clicked.`);
  const shown = (scope, n) => scope.locator(`:text-is("${n}")`).filter({ visible: true });
  const cells = cellScope.locator(dayNumberSelector(day)).filter({ visible: true });
  await cells.first().waitFor({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
  if (monthProven) {
    const heading = hints.header ? root.locator(hints.header).first() : null;
    for (let up = 1; up <= (heading ? 8 : 1); up++) {
      const block = heading ? heading.locator(`xpath=ancestor::*[${up}]`) : cellScope;
      const months = await countOn(shown(block, 15));
      if (months === 0) continue;
      if (months !== 1) break; // several months under one heading, or no answer
      // One month: a second cell with this number is the month before's (late days) or the month after's (early days).
      const own = day < 15 ? shown(block, day).first() : shown(block, day).last();
      const cell = own.and(cells);
      if (await countOn(cell) !== 1) throw refuse(`Day ${day} cannot be picked in the calendar`);
      return cell;
    }
  }
  // Days that cannot be picked count too: the asked one may be among them, and the other is another month's.
  const matches = await countOn(shown(cellScope, day));
  if (matches === EVAL_TIMED_OUT || matches > 1) {
    throw refuse(`The calendar shows more than one day ${day} and nothing says which month each is in`);
  }
  return cells.first();
}

// Drives one root's calendar grid to the target date: open (unless the grid's already up, as on
// a range's second leg) -> nav to the target month, bounded and boundary-aware -> click the day
// cell, preferring a machine-readable attribute rebuilt for THIS date over the recorded (and only
// ever valid for the recording's own day) cell selector -> optional time option for a datetime.
async function _driveDatePickerGrid(root, parsed, hints, step) {
  if (hints.role !== "range_end" && hints.open) {
    const probe = datePickerProbe(hints);
    const alreadyOpen = probe
      ? await root.locator(probe).first().isVisible().catch(() => false)
      : false;
    if (!alreadyOpen) {
      await _gatedClick(root.locator(hints.open).first(), step, ACTION_TIMEOUT_MS);
    }
  }
  const probe = datePickerProbe(hints);
  if (probe) {
    await root.locator(probe).first().waitFor({ state: "visible", timeout: ACTION_TIMEOUT_MS });
  }

  let monthProven = false; // something on the calendar says it is on the target month
  if (hints.year_select || hints.month_select) {
    // react-datepicker's showMonthDropdown/showYearDropdown mode and equivalents (MUI's, Ant
    // Design's year-picker views) — month/year navigation is a pair of native <select>s, not
    // click-through prev/next buttons. selectOption by LABEL, never by value: the option's raw
    // value isn't standardized across libraries (react-datepicker's month value is 0-indexed;
    // others use 1-indexed or the month name itself), but every one of them renders a real
    // English month name / year number as the visible option text.
    let listsSet = true;
    if (hints.year_select) {
      await root.locator(hints.year_select).first()
        .selectOption({ label: String(parsed.year) }, { timeout: SECONDARY_ACTION_TIMEOUT_MS })
        .catch(() => { listsSet = false; }); // best-effort nav — the day-cell click below is what actually throws on failure
    }
    if (hints.month_select) {
      const label = monthLabel(parsed.month);
      if (label) {
        await root.locator(hints.month_select).first()
          .selectOption({ label }, { timeout: SECONDARY_ACTION_TIMEOUT_MS })
          .catch(() => { listsSet = false; });
      }
    }
    // With no heading to read the month from, a list that could not be set means the day would be clicked in whatever
    // month shows: stop instead (MD-04 review).
    if (!listsSet && !hints.header) {
      throw new Error("The calendar's year or month list could not be set, and nothing on the page shows which month it is on, so no date was set.");
    }
    monthProven = Boolean(listsSet && hints.year_select && hints.month_select);
  } else if (hints.header && (hints.next || hints.prev)) {
    for (let i = 0; i < MAX_NAV_CLICKS; i++) {
      const headerText = await root.locator(hints.header).first()
        .innerText({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => "");
      const delta = monthDelta(headerText, parsed.year, parsed.month);
      if (delta === null || delta === 0) break; // unparseable header, or already on target month
      const navSelector = delta > 0 ? hints.next : hints.prev;
      if (!navSelector) break;
      await _gatedClick(root.locator(navSelector).first(), step, SECONDARY_ACTION_TIMEOUT_MS);
      // A disabled min/max boundary means this click did nothing — stop rather than loop until
      // MAX_NAV_CLICKS on a header that will never reach the target.
      const after = await root.locator(hints.header).first()
        .innerText({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => "");
      if (after === headerText) break;
    }
  }

  // Never click a day on a calendar that is showing another month: the day number is right, the date is not.
  if (hints.header) {
    const shown = await root.locator(hints.header).first()
      .innerText({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => "");
    if (!headerMatches(shown, parsed.year, parsed.month)) {
      const now = parseHeader(shown);
      throw new Error(`The calendar shows ${monthLabel(now.month)} ${now.year}, not ${monthLabel(parsed.month)} ${parsed.year}.`);
    }
    if (parseHeader(shown)) monthProven = true;
  }

  const cellScope = hints.grid ? root.locator(hints.grid) : root;
  const machineSelector = machineCellSelector(hints.cell_attr, _isoFor(parsed).slice(0, 10));
  let cellClicked = false;
  if (machineSelector) {
    try {
      const cell = cellScope.locator(machineSelector).first();
      await evalOn(cell, pageScripts.markDateSource, false, SECONDARY_ACTION_TIMEOUT_MS).catch(() => {});
      await _gatedClick(cell, step, SECONDARY_ACTION_TIMEOUT_MS);
      cellClicked = true;
    } catch (_) { /* fall through to the day-number strategy */ }
  }
  if (!cellClicked) {
    // The cells carry their dates, the asked one is not there, and the month is not known: that number is another month's.
    if (machineSelector && !monthProven) {
      throw new Error(`The calendar does not show ${_isoFor(parsed).slice(0, 10)}, so no day was clicked.`);
    }
    const cell = await _dayCell(root, cellScope, hints, parsed.day, monthProven);
    await evalOn(cell, pageScripts.markDateSource, false, SECONDARY_ACTION_TIMEOUT_MS).catch(() => {});
    await _gatedClick(cell, step, SECONDARY_ACTION_TIMEOUT_MS);
  }

  if (hints.kind === "datetime" && hints.time_option) {
    await cellScope.locator(`:text-is(${JSON.stringify(hints.time_option)})`).first()
      .click({ timeout: SECONDARY_ACTION_TIMEOUT_MS })
      .catch(() => {}); // best-effort — the day-cell click above already landed the date itself
  }
}

async function _runDatePickerGrid(page, step, inputs, parsed, hints) {
  const roots = await rootCandidates(page, step, inputs);
  if (!roots.length) {
    throw new Error("date_pick: containing frame could not be located");
  }
  let lastErr = null;
  for (const root of roots) {
    try {
      await _driveDatePickerGrid(root, parsed, hints, step);
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  throw markMayHaveActed(lastErr || new Error("date_pick: calendar grid could not be driven"));
}

Object.assign(HANDLERS, {
  date_pick: async (page, step, inputs, ctx) => {
    const hints = asObject(asObject(step.handler_hints).date_picker);
    // A relative date ("always today", "a week from today"): the author said the recorded date was
    // only ever an offset from the day it was recorded, so the date is worked out now, not replayed.
    const value = Number.isInteger(hints.date_offset_days)
      ? dateFromOffset(hints.date_offset_days)
      : typedText(step.value, inputs);
    const parsed = parseDateInput(value, hints.display_format);
    const isCustomPicker = asObject(step.handler_hints).control_kind === "date_picker";
    // A plain text field the user typed a date into during recording (compiler/date_picker.py::
    // convert_typed_date_steps): fill the app's own recorded format, no calendar to fall back to.
    const isTextField = hints.kind === "text_field";

    // The step learned this application's date format at compile time, so a value that can't be
    // read as a date is the caller's mistake — say so instead of typing garbage into the field.
    if (!parsed && hints.display_format) {
      throw Object.assign(
        new Error(`${JSON.stringify(value)} is not a valid date; send one like 2026-09-25`),
        { badInput: true },
      );
    }

    // Unparseable value: native <input type=month|week|time> never produces a full ISO
    // date/datetime (bridge.js records their raw "2026-09"/"2026-W38"/"14:30" as-is), so
    // date_picker.js correctly refuses to parse them. Original unconditional fill/click, exactly
    // as before this feature existed — nothing below this branch ever applied to these types.
    if (!parsed) {
      await runLocatorStep(page, step, inputs, async locator => {
        try {
          await locator.fill(value, { timeout: ACTION_TIMEOUT_MS });
        } catch (_) {
          await locator.click({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
        }
      });
      return;
    }

    // Typed-first: covers native <input type=date|datetime-local> unconditionally (their fill
    // format IS the ISO value, and handler_hints.date_picker.display_format is always empty for
    // them) and most custom widgets outright, since many accept direct typed input even when the
    // recording drove the grid to produce it.
    const displayValue = formatForDisplay(parsed, hints.display_format || "") || _isoFor(parsed);
    let typedOk = false;
    // A month-name box ("Dec 23, 2026", "Tue, Jan 19") on a popup calendar: typed, left with Tab, and it must then
    // read exactly that (BUILD-132). Once typed there is no calendar fallback.
    const format = hints.display_format || "";
    const namedMonth = isCustomPicker && parsed.hour == null && hints.strategy !== "grid_only" && format.includes("MMM");
    let typed = false;
    let kept = "";
    let tooFar = false;
    // The box, or while its popup is still open the popup's own copy of it: some sites fill the box only on "Done" (MD-29).
    const readKept = async (locator) => {
      try { kept = await locator.inputValue({ timeout: SECONDARY_ACTION_TIMEOUT_MS }); } catch (_) { /* unreadable: not kept */ }
      if (kept.trim() === displayValue) return;
      const copy = await evalOn(locator, pageScripts.popupCopyValue).catch(() => null);
      if (typeof copy === "string" && copy.trim() === displayValue) kept = copy;
    };
    const notKept = () => markMayHaveActed(new Error(`date_pick: the date box did not keep "${displayValue}" (it shows "${kept}")`));
    // grid_only (an inline always-visible calendar, no anchored field — see date_picker.py) has
    // nothing to type into at all: the step's own compiled target is the day cell itself, so a
    // typed attempt would only burn the full action timeout on a guaranteed-to-fail fill().
    // Same when the app's own date format was never learned: typing ISO text into a box that expects another
    // format lands on the wrong date, so drive the calendar instead.
    if (!(isCustomPicker && (hints.strategy === "grid_only" || !hints.display_format))) {
      try {
        await runLocatorStep(page, step, inputs, async locator => {
          if (namedMonth) {
            if (typed) return; // the wait loop around this never types a second time
            // Real keystrokes, not fill(): some boxes move focus into a second input inside the popup as they open.
            // A read-only box, or a target that is not a text box, throws here and keeps the calendar fallback.
            if (!(await locator.isEditable({ timeout: ACTION_TIMEOUT_MS })) || (await evalOn(locator, pageScripts.isTextBox)) !== true) {
              throw new Error("date box cannot be typed into");
            }
            // With no year in the box the read-back cannot show which year the site picked: only the coming 11 months are safe.
            const iso = _isoFor(parsed);
            if (!format.includes("Y") && (iso < dateFromOffset(0) || iso > dateFromOffset(334))) {
              tooFar = true;
              return;
            }
            await locator.click({ timeout: ACTION_TIMEOUT_MS });
            await page.waitForTimeout(300); // the popup may take the focus a moment later
            // Not in a text box: the keys would be the page's own shortcuts. Leave it to the calendar.
            if ((await evalOn(locator, pageScripts.isTextBox, true)) !== true) return;
            typed = true;
            await evalOn(locator, pageScripts.markDateSource, true);
            await page.keyboard.press("ControlOrMeta+a");
            await page.keyboard.type(displayValue);
            await page.keyboard.press("Tab");
            await page.waitForTimeout(500); // a box that refuses a date puts the old one back on blur, sometimes late
            await readKept(locator);
            typedOk = kept.trim() === displayValue;
            return;
          }
          await locator.fill(displayValue, { timeout: ACTION_TIMEOUT_MS });
          // Enter is skipped for a custom picker: focusing the field to fill() it can open a
          // popup calendar as a side effect (e.g. jQuery UI's showOn:'focus'), and Enter on an
          // OPEN popup calendar finalizes/closes it right there — confirmed live against
          // jqueryui.com's own datepicker demo, where that close (and the grid fallback's
          // immediate re-open right after) races the widget's own fade animation queue and can
          // leave the calendar getting yanked shut mid-click several actions later, well past
          // this step. A native input has no popup to corrupt, so it keeps pressing Enter for
          // widgets that need it to commit.
          if (!isCustomPicker && !isTextField) {
            try { await locator.press("Enter", { timeout: SECONDARY_ACTION_TIMEOUT_MS }); } catch (_) { /* not every widget commits on Enter */ }
          }
          let actual = "";
          try { actual = await locator.inputValue({ timeout: SECONDARY_ACTION_TIMEOUT_MS }); } catch (_) { /* not every widget is a real <input> */ }
          typedOk = _dateValueMatches(actual, parsed, hints.display_format, { trustIsoEquality: !isCustomPicker && !isTextField });
        });
      } catch (err) {
        if (!isCustomPicker) throw err; // no grid fallback exists for a native input
        typedOk = false;
      }
    }

    if (tooFar) {
      throw Object.assign(
        new Error(`This date box shows no year, so it can only take a date from today to 11 months ahead, not ${_isoFor(parsed)}.`),
        { badInput: true },
      );
    }

    if (typedOk) {
      // The box holds the asked date, read back: that is the proof. Nothing else on the page may change, and a
      // scheduled run used to stop as "couldn't confirm" for it (T-BUG-08).
      if (ctx) ctx.heldValue = true;
      return;
    }
    if (typed) throw notKept();
    if (!isCustomPicker) {
      // Native <input type=date|datetime-local>: fill() didn't throw, but the readback doesn't
      // match what was typed — used to return here as a silent success. There is no grid
      // fallback for a native input, and no compile-time value_equals assertion behind this
      // either (date_pick.py never emits one for the typed-first/native path) — this readback
      // check IS the post-condition, so it must actually fail the step.
      throw markMayHaveActed(new Error(`date_pick: field value after fill does not match "${displayValue}"`));
    }

    // Grid fallback: only for a compiled custom-calendar step whose typed attempt didn't stick —
    // drives the widget open->nav->day-cell (+time) instead of guessing.
    await _runDatePickerGrid(page, step, inputs, parsed, hints);
    // A day number is not a date: a month-name box must also read the asked date after a calendar pick (BUILD-132).
    if (namedMonth) {
      await page.waitForTimeout(500);
      kept = "";
      try {
        await runLocatorStep(page, step, inputs, async locator => {
          await readKept(locator);
        });
      } catch (_) { /* unreadable: not kept */ }
      if (kept.trim() !== displayValue) throw notKept();
      if (ctx) ctx.heldValue = true;
    }
  },
});

module.exports = { _dateValueMatches };
