"use strict";
// PG-09 / PG-17: "Always the first row" (owner, 2026-12-25). The click acts on the row on top of the list, whatever it
// says, and stops when there is no row, when two lists show, or when the row lacks the part that was clicked.
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { resolveStep } = require("../../app/resolution");

const click = (binding) => ({
  type: "click",
  identity_bundle: { signals: [{ engine: "css-structural", selector: binding.spot || ":scope", durability: 0.4 }], fingerprint: { tag: "td" }, frame_chain: [] },
  entity_binding: { container_selector: "table > tbody > tr:visible", identifier: "", position: 1, confirmed: true, spot_like: { cells: 2 }, ...binding },
});
const mails = (list) => `<table><tbody>${list.map((m) => `<tr><td>from</td><td>${m}</td></tr>`).join("")}</tbody></table>`;
const SPOT = ":scope > td:nth-of-type(2)";

test("the first row is taken by its place, and nothing else is", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const text = async (b) => (await resolveStep(page, click(b), {})).innerText();
    await page.setContent(mails(["Newest today", "Older"]));
    assert.strictEqual(await text({ spot: SPOT }), "Newest today");
    assert.match(await text({ self_target: true }), /Newest today/);
    // A list the page hides (an inbox behind the search) does not count.
    await page.setContent(`<div style="display:none">${mails(["Hidden"])}</div>${mails(["Shown"])}`);
    assert.strictEqual(await text({ spot: SPOT }), "Shown");
    // No row, two lists, no such part, or nobody confirmed it: it never clicks something else.
    await page.setContent(mails([]));
    await assert.rejects(resolveStep(page, click({ spot: SPOT }), {}), (e) => e.entityNotFound === true);
    await page.setContent(mails(["A"]) + mails(["B"]));
    await assert.rejects(resolveStep(page, click({ spot: SPOT }), {}), (e) => e.entityNotFound === true);
    await page.setContent(mails(["A"]));
    await assert.rejects(resolveStep(page, click({ spot: ":scope > td:nth-of-type(9)" }), {}), (e) => e.resolveMiss === true);
  } finally { await browser.close(); }
});

test("a list that is being redrawn is not read until it is still", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(mails(["Before the search"]));
    await page.evaluate(() => { let n = 0; window.redraw = setInterval(() => { document.querySelectorAll("td")[1].textContent = `Row ${n++}`; }, 50); });
    await assert.rejects(resolveStep(page, click({ spot: SPOT }), {}), (e) => e.resolveMiss === true);
    await page.evaluate(() => { clearInterval(window.redraw); document.querySelectorAll("td")[1].textContent = "After the search"; });
    assert.strictEqual(await (await resolveStep(page, click({ spot: SPOT }), {})).innerText(), "After the search");
  } finally { await browser.close(); }
});

test("another button at that spot of the first row is never pressed, nor the headings", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const table = (...rows) => page.setContent(`<table><tbody>${rows.map((r) => `<tr>${r}</tr>`).join("")}</tbody></table>`);
    const row = (...names) => `<td>Item</td><td>${names.map((n) => `<a href="#">${n}</a>`).join("")}</td>`;
    const spot = ":scope > td:nth-of-type(2) > a:nth-of-type(1)";
    const find = (spot_like, at = spot) => resolveStep(page, click(at ? { spot: at, spot_like } : { self_target: true, spot_like }), {});
    const refused = (p) => assert.rejects(p, (e) => e.resolveMiss === true);
    await table(row("Delete"), row("View", "Delete"));
    await refused(find({ label: "View", cells: 2 }));                                 // the words the rows share
    await refused(find({ tag: "a", role: "", controls: 2, cells: 2 }));               // or as many buttons as were there
    await refused(find({}));                                                         // nothing to hold it to
    await table(row("View", "Delete"), row("Delete"));
    assert.strictEqual(await (await find({ label: "View", cells: 2 })).innerText(), "View");
    assert.strictEqual(await (await find({ tag: "a", role: "", controls: 2, cells: 2 })).innerText(), "View");
    // The same shape, but its words now remove or send something and the recorded ones did not.
    const shape = { tag: "a", role: "", controls: 1, cells: 2 };
    await table(row("Delete"), row("Mail A"));
    await refused(find(shape));
    assert.strictEqual(await (await find({ ...shape, risky: true })).innerText(), "Delete");
    await table(row("Mail B"), row("Mail A"));
    assert.strictEqual(await (await find(shape)).innerText(), "Mail B");
    // PG-39: words the control takes from its row name the item. Only behind the recorded words, and only words the row shows.
    const named = (title, name) => `<td>${title}</td><td><a href="#" aria-label="${name}"><i>x</i></a></td>`;
    const led = { ...shape, lead: "Download PDF for" };
    await table(named("Change of <b>Transfer</b> Agent", "Download PDF for Change of Transfer Agent"));
    assert.ok(await find(led));
    await assert.rejects(find(shape), /name may mean it changes, sends or removes/);
    for (const [title, name] of [["Report", "Delete PDF for Report"], ["Report", "Download PDF for Report and delete"], ["Delete", "Delete"], ["Delete", "Delete Download PDF for"]]) {
      await table(named(title, name));
      await refused(find(led));
    }
    // A plain cell that is no control holds the item's own words ("Please send ..."): not a button's.
    await table("<td>Bank</td><td>Please send the order</td>");
    assert.ok(await find({ tag: "td", role: "", controls: 0, cells: 2 }, ":scope > td:nth-of-type(2)"));
    await table("<th>Name</th><th>Actions</th>", row("View"));
    await refused(find({ cells: 2 }, ""));
    await table("<td colspan=2>Nothing found</td>");
    await refused(find({ tag: "td", role: "", controls: 0, cells: 2 }, ":scope > td:nth-of-type(1)"));
  } finally { await browser.close(); }
});
