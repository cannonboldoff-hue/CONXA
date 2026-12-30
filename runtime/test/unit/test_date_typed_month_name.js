"use strict";
// BUILD-132: a month-name date box on a popup calendar is typed, left with Tab, and must read back exactly.
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { executeStep } = require("../../app/handlers");
const { dateFromOffset, parseDateValue, formatForDisplay } = require("../../app/page/date_picker");

const stepFor = (format) => ({ type: "date_pick", selector: "#d", value: "{{date}}",
  identity_bundle: { signals: [{ engine: "css-id", selector: "#d", durability: 0.9 }] },
  handler_hints: { control_kind: "date_picker", date_picker: { display_format: format, open: "#d", strategy: "typed_first" } } });

test("month-name date boxes", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const box = async (script = "", attrs = "") => {
    await page.setContent(`<input id="d" value="Jan 1, 2026" ${attrs}><input><script>${script}</script>`);
  };
  const iso = dateFromOffset(30);
  const parsed = parseDateValue(iso);

  await t.test("kept after Tab: held", async () => {
    await box();
    const io = {};
    await executeStep(page, stepFor("MMM D, YYYY"), { date: iso }, io);
    assert.strictEqual(await page.inputValue("#d"), formatForDisplay(parsed, "MMM D, YYYY"));
    assert.strictEqual(io.heldValue, true);
  });

  await t.test("focus moved into a second input as it opens: still typed and read back", async () => {
    await page.setContent(`<input id="d"><input id="p"><script>
      d.onfocus = () => p.focus(); p.oninput = () => { d.value = p.value; };</script>`);
    await executeStep(page, stepFor("ddd, MMM D"), { date: iso }, {});
    assert.strictEqual(await page.inputValue("#d"), formatForDisplay(parsed, "ddd, MMM D"));
  });

  for (const [name, script] of [
    ["reverts on blur", "d.onblur = () => { d.value = 'Jan 1, 2026'; };"],
    ["reverts a little late", "d.onblur = () => setTimeout(() => { d.value = 'Jan 1, 2026'; }, 100);"],
    ["adds text around the date", "d.onblur = () => { d.value = 'x ' + d.value; };"],
  ]) {
    await t.test(`${name}: the step fails as may-have-acted`, async () => {
      await box(script);
      await assert.rejects(executeStep(page, stepFor("MMM D, YYYY"), { date: iso }, {}),
        (e) => /did not keep/.test(e.message) && e.mayHaveActed === true);
    });
  }

  await t.test("no year: a past or far date is refused before anything is typed", async () => {
    for (const bad of [dateFromOffset(-1), dateFromOffset(400)]) {
      await box();
      await assert.rejects(executeStep(page, stepFor("ddd, MMM D"), { date: bad }, {}), (e) => e.badInput === true);
      assert.strictEqual(await page.inputValue("#d"), "Jan 1, 2026");
    }
  });
});

test("month-name format: what is not typed goes to the calendar, which is checked", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const iso = dateFromOffset(30);
  const parsed = parseDateValue(iso);
  const day = parsed.day;
  const calendar = (writes, months = 1, attrs = "readonly") => page.setContent(`<input id="d" ${attrs}>
    <div id="cal">${`<button onclick="d.value='${writes}'">${day}</button>`.repeat(months)}</div>`);
  const step = (format) => {
    const s = stepFor(format);
    Object.assign(s.handler_hints.date_picker, { grid: "#cal" });
    return s;
  };
  const want = formatForDisplay(parsed, "MMM D, YYYY");

  await t.test("a read-only box uses the calendar", async () => {
    await calendar(want);
    await executeStep(page, step("MMM D, YYYY"), { date: iso }, {});
    assert.strictEqual(await page.inputValue("#d"), want);
  });

  await t.test("the box holds another date after the calendar pick: fails as may-have-acted", async () => {
    await calendar("Dec 24, 2001");
    await assert.rejects(executeStep(page, step("MMM D, YYYY"), { date: iso }, {}),
      (e) => /did not keep/.test(e.message) && e.mayHaveActed === true);
  });

  await t.test("two visible days with that number and no month heading: nothing is clicked", async () => {
    await calendar(want, 2);
    await assert.rejects(executeStep(page, step("MMM D, YYYY"), { date: iso }, {}), /more than one/);
    assert.strictEqual(await page.inputValue("#d"), "");
  });

  await t.test("a day cell is never typed into", async () => {
    await page.setContent(`<div role="gridcell" id="d" tabindex="0">${day}</div><input id="other">
      <script>d.onclick = () => other.focus();</script>`);
    await assert.rejects(executeStep(page, step("MMM D, YYYY"), { date: iso }, {}));
    assert.strictEqual(await page.inputValue("#other"), "");
  });

  await t.test("no year, read-only box: a far date still uses the calendar", async () => {
    const far = dateFromOffset(400);
    const p = parseDateValue(far);
    const shown = formatForDisplay(p, "ddd, MMM D");
    await page.setContent(`<input id="d" readonly><div id="cal"><button onclick="d.value='${shown}'">${p.day}</button></div>`);
    await executeStep(page, step("ddd, MMM D"), { date: far }, {});
    assert.strictEqual(await page.inputValue("#d"), shown);
  });
});

test("BUILD-132: a calendar pick takes the day of the asked month only", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  // Every cell writes its own full date into window.got; `mark` adds attributes to a cell.
  const cell = (iso, mark = "") => `<button ${mark} onclick="window.got='${iso}'">${Number(iso.slice(8))}</button>`;
  const month = (ym, days, mark) => Array.from({ length: days }, (_, i) => {
    const iso = `${ym}-${String(i + 1).padStart(2, "0")}`;
    return cell(iso, mark ? mark(iso) : "");
  }).join("");
  const pick = async (html, hints, date) => {
    await page.setContent(`<input id="d" readonly><div id="cal">${html}</div>`);
    await page.evaluate(() => { window.got = ""; });
    const s = stepFor("");
    Object.assign(s.handler_hints.date_picker, { grid: "#cal", header: "#h", ...hints });
    let error = null;
    try { await executeStep(page, s, { date }, {}); } catch (e) { error = e; }
    return { error, got: await page.evaluate(() => window.got || "") };
  };
  // Google Flights: all months on the page, the current year left out of its heading, so the heading read is January's.
  const flights = (mark) => `<div><div>December</div>${month("2026-12", 31)}</div><div><div id="h">January 2027</div>${month("2027-01", 31, mark)}</div>`;

  await t.test("many months on the page: the day under the asked month's heading", async () => {
    assert.strictEqual((await pick(flights(), {}, "2027-01-24")).got, "2027-01-24");
  });

  await t.test("the asked day cannot be picked: the same number in another month is not pressed", async () => {
    const { error, got } = await pick(flights((iso) => (iso === "2027-01-24" ? 'aria-disabled="true"' : "")), {}, "2027-01-24");
    assert.ok(error);
    assert.strictEqual(got, "");
  });

  await t.test("days of the months around it, not marked as such, are not taken", async () => {
    const html = `<b id="h">January 2027</b>${["28", "29", "30", "31"].map((d) => cell(`2026-12-${d}`)).join("")}${month("2027-01", 31)}${cell("2027-02-01")}${cell("2027-02-02")}`;
    assert.strictEqual((await pick(html, {}, "2027-01-28")).got, "2027-01-28");
    assert.strictEqual((await pick(html, {}, "2027-01-02")).got, "2027-01-02");
  });

  await t.test("one heading over two months: nothing is pressed", async () => {
    const { error, got } = await pick(`<b id="h">January 2027</b><p>${month("2026-12", 31)}</p><p>${month("2027-01", 31)}</p>`, {}, "2027-01-24");
    assert.match(String(error && error.message), /more than one day 24/);
    assert.strictEqual(got, "");
  });

  for (const mark of ['aria-disabled="true"', 'class="disabled"', 'class="outside-range"']) {
    await t.test(`one heading over two months, asked day not available (${mark}): nothing is pressed`, async () => {
      const html = `<b id="h">January 2027</b><p>${month("2027-01", 31, (iso) => (iso === "2027-01-24" ? mark : ""))}</p><p>${month("2027-02", 28)}</p>`;
      const { error, got } = await pick(html, {}, "2027-01-24");
      assert.strictEqual(got, "");
      assert.match(String(error && error.message), /more than one day 24/);
    });
  }

  await t.test("cells that carry their date, asked date not on the page, no heading: nothing is pressed", async () => {
    const html = month("2026-12", 31, (iso) => `data-date="${iso}"`);
    const { error, got } = await pick(html, { header: "", cell_attr: "data-date" }, "2027-01-24");
    assert.ok(error);
    assert.strictEqual(got, "");
  });

  await t.test("data-iso cells are found by their date", async () => {
    const mark = (iso) => `data-iso="${iso}"`;
    const html = month("2026-12", 31, mark) + month("2027-01", 31, mark);
    assert.strictEqual((await pick(html, { header: "", cell_attr: "data-iso" }, "2027-01-24")).got, "2027-01-24");
  });
});

test("BUILD-132: keys go only into a text box", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const iso = dateFromOffset(30);

  await t.test("the click moves focus off the box: no key is pressed", async () => {
    await page.setContent(`<input id="d"><button id="b">x</button><script>window.keys = 0;
      d.onfocus = () => b.focus(); document.onkeydown = () => { window.keys++; };</script>`);
    await assert.rejects(executeStep(page, stepFor("MMM D, YYYY"), { date: iso }, {}));
    assert.strictEqual(await page.evaluate(() => window.keys), 0);
  });

  await t.test("a button-type input is not typed into", async () => {
    await page.setContent(`<input id="d" type="button" value="Pick"><script>window.keys = 0;
      document.onkeydown = () => { window.keys++; };</script>`);
    await assert.rejects(executeStep(page, stepFor("MMM D, YYYY"), { date: iso }, {}));
    assert.strictEqual(await page.evaluate(() => window.keys), 0);
  });

  await t.test("focus moved into the second box a little late: the whole date still lands there", async () => {
    await page.setContent(`<input id="d"><input id="p"><script>
      d.onfocus = () => setTimeout(() => p.focus(), 100); p.oninput = () => { d.value = p.value; };</script>`);
    await executeStep(page, stepFor("MMM D, YYYY"), { date: iso }, {});
    assert.strictEqual(await page.inputValue("#d"), formatForDisplay(parseDateValue(iso), "MMM D, YYYY"));
  });
});

test("MD-29: the popup's own copy of the date box is read while the popup is open", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const iso = dateFromOffset(30);
  const want = formatForDisplay(parseDateValue(iso), "ddd, MMM D");
  // Google Flights: the main box takes the date only when Done is pressed.
  const flights = (label, script = "", attrs = "") => page.setContent(`<input id="d" aria-label="Departure" ${attrs}>
    <div role="dialog" id="pop"><input id="p" aria-label="${label}"><input id="r" aria-label="Return"></div>
    <script>d.onfocus = () => p.focus(); ${script}</script>`);

  await t.test("the copy keeps the date: held", async () => {
    await flights("Departure");
    const io = {};
    await executeStep(page, stepFor("ddd, MMM D"), { date: iso }, io);
    assert.strictEqual(await page.inputValue("#p"), want);
    assert.strictEqual(io.heldValue, true);
  });

  for (const [name, args] of [
    ["the copy puts another date back", ["Departure", "p.onblur = () => { p.value = 'Tue, Jan 5'; };"]],
    ["the box that took the keys is another date's", ["Return date"]],
    ["the popup closed without giving the date to the main box", ["Departure", "p.onblur = () => { pop.style.display = 'none'; };"]],
  ]) {
    await t.test(`${name}: the step fails`, async () => {
      await flights(...args);
      await assert.rejects(executeStep(page, stepFor("ddd, MMM D"), { date: iso }, {}),
        (e) => /did not keep/.test(e.message) && e.mayHaveActed === true);
    });
  }
});

test("MD-29 review: another dialog's box with the same label never proves the date", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const iso = dateFromOffset(30);
  const want = formatForDisplay(parseDateValue(iso), "MMM D, YYYY");
  const payment = `<div role="dialog"><h2>Edit payment</h2><input aria-label="Date" value="${want}"></div>`;

  await t.test("typed: the main box refuses the date", async () => {
    await page.setContent(`<input id="d" aria-label="Date" value="Jan 1, 2026">${payment}
      <script>d.onblur = () => { d.value = 'Jan 1, 2026'; };</script>`);
    const io = {};
    await assert.rejects(executeStep(page, stepFor("MMM D, YYYY"), { date: iso }, io), /did not keep/);
    assert.notStrictEqual(io.heldValue, true);
  });

  await t.test("calendar pick: the calendar is not in that dialog", async () => {
    const day = parseDateValue(iso).day;
    await page.setContent(`<input id="d" aria-label="Date" readonly value="Jan 1, 2026">${payment}
      <div id="cal"><button>${day}</button></div>`);
    const s = stepFor("MMM D, YYYY");
    Object.assign(s.handler_hints.date_picker, { grid: "#cal" });
    await assert.rejects(executeStep(page, s, { date: iso }, {}), /did not keep/);
  });

  await t.test("calendar pick: the copy in the calendar's own dialog still counts", async () => {
    const day = parseDateValue(iso).day;
    await page.setContent(`<input id="d" aria-label="Date" readonly value="Jan 1, 2026">
      <div role="dialog"><input id="p" aria-label="Date"><div id="cal"><button onclick="p.value='${want}'">${day}</button></div></div>`);
    const s = stepFor("MMM D, YYYY");
    Object.assign(s.handler_hints.date_picker, { grid: "#cal" });
    const io = {};
    await executeStep(page, s, { date: iso }, io);
    assert.strictEqual(io.heldValue, true);
  });
});

test("MD-29 review: a Done button whose words name the recorded date is still pressed for another date", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<div role="dialog"><button class="nCP5yc AjY5Oe" data-idom-class="nCP5yc AjY5Oe DuMIQc"
    aria-label="Done. Search for one-way flights, departing on March 5, 2027" onclick="window.done = 1">Done</button></div>`);
  const step = { type: "click", selector: "", identity_bundle: {
    signals: [
      { engine: "attr", selector: '[data-idom-class="nCP5yc AjY5Oe DuMIQc"]', durability: 0.96, orthogonality_class: "named-attr", unique_at_compile: true },
      { engine: "text_based", selector: 'internal:text="Done"', durability: 0.35, orthogonality_class: "visible-text" },
    ],
    fingerprint: { role: "button", tag: "button", inner_text: "Done",
      aria_label: "Done. Search for one-way flights, departing on January 24, 2027", css_class_tokens: ["AjY5Oe", "nCP5yc"] } } };
  await executeStep(page, step, { departure: "2027-03-05" }, {});
  assert.strictEqual(await page.evaluate(() => window.done), 1);
  // A date this run was not given is still a different button.
  await page.evaluate(() => { window.done = 0; });
  await assert.rejects(executeStep(page, step, { departure: "2027-04-01" }, {}), /not on the page/);
  await assert.rejects(executeStep(page, step, {}, {}), /not on the page/);
  assert.strictEqual(await page.evaluate(() => window.done), 0);
});

test("MD-35: a Done button whose date is filled in late is waited for, never pressed before it", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const DATED = "Done. Search for one-way flights, departing on March 8, 2027";
  // Google Flights on a slow computer: the button says "Done. " until the page has worked through the typed date.
  const flights = async (first, later, ms) => {
    await page.setContent(`<div role="dialog"><button class="nCP5yc" onclick="window.done = (window.done || 0) + 1; window.said = this.ariaLabel">Done</button></div>`);
    await page.evaluate(([a, b, wait]) => {
      window.done = 0;
      const el = document.querySelector("button");
      el.ariaLabel = a;
      if (b) setTimeout(() => { el.ariaLabel = b; }, wait);
    }, [first, later, ms]);
  };
  const step = (label = "Done. Search for one-way flights, departing on January 24, 2027") => ({ type: "click", selector: "", destructive: true, identity_bundle: {
    signals: [{ engine: "css", selector: "button.nCP5yc" }],
    fingerprint: { role: "button", tag: "button", inner_text: "Done", aria_label: label, css_class_tokens: ["nCP5yc"] } } });
  const inputs = { departure: "2027-03-08" };

  await t.test("the date arrives after the normal wait: pressed once, with the date on it", async () => {
    await flights("Done. ", DATED, 4500);
    const s = step();
    await executeStep(page, s, inputs, {});
    assert.deepStrictEqual(await page.evaluate(() => [window.done, window.said]), [1, DATED]);
    assert.strictEqual(s._doubt, undefined, "a later failure is not blamed on the name");
  });

  await t.test("another date arrives: not pressed", async () => {
    await flights("Done. ", DATED.replace("March 8", "March 9"), 1000);
    await assert.rejects(executeStep(page, step(), inputs, {}), (e) => e.elementDoubt === true);
    assert.strictEqual(await page.evaluate(() => window.done), 0);
  });

  await t.test("a different or shortened name with no date to wait for stops as fast as before", async () => {
    for (const [recorded, live] of [[undefined, "Reset"], [undefined, "Do"], ["Done. Search for flights", "Done."]]) {
      await flights(live);
      const at = Date.now();
      await assert.rejects(executeStep(page, step(recorded), inputs, {}), (e) => e.elementDoubt === true);
      assert.ok(Date.now() - at < 8000, `${live}: ${Date.now() - at} ms`);
      assert.strictEqual(await page.evaluate(() => window.done), 0);
    }
  });
});
