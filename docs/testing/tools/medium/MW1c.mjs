// Medium MW1c (substitute for the Google Analytics demo): AMFI NAV history, a public page with no sign-in. A scheme
// list that depends on the chosen fund, a date range, then the Excel export. Usage: node MW1c.mjs <cdpPort> [--runs-only]
// The check reads the saved .xlsx and compares it with the same question asked afresh in a clean browser.
import { runMd, sleep, fail } from "./md.mjs";
import { AMFI, FUND, SCHEME, navRange, navWrong, navLive, sheetCells } from "./helpers.mjs";

const typed = (iso) => iso.split("-").reverse().join(""); // the date box takes day, month, year
// The left end of a date box is its day part; a real click in the middle would land in the month.
const dayPart = (box) => ({
  scrollIntoViewIfNeeded: () => box.scrollIntoViewIfNeeded(),
  waitFor: (o) => box.waitFor(o),
  boundingBox: async () => { const b = await box.boundingBox(); return { x: b.x + 14, y: b.y, width: 16, height: b.height }; },
});

await runMd({
  id: "MW1c",
  title: "NAV history export",
  approvedName: "QA-MD-MW1c NAV history export",
  choices: [/^Always/i, /^The same dates every time/i,/same (place|one|thing) every time/i, "Yes, show it", /^Stop\b/i, /^No, always/i, /^No, that only happened once/i, /^No, just go ahead/i, /newest/i],
  vary: [],
  proof: "NAV date",
  untick: true,
  async record(app, stamp) {
    const [from, to] = navRange(stamp);
    await app.address(AMFI);
    const page = app.recPage();
    const one = (s, opts) => page.locator(s, opts).locator("visible=true").first();
    const box = page.getByRole("combobox");
    await app.realClick(page.getByText("Historical NAV for a period", { exact: true }).first());
    await app.realClick(box.nth(0));
    await app.type("SBI");
    await app.realClick(page.getByRole("option", { name: FUND, exact: true }));
    await sleep(2000);
    await app.realClick(box.nth(1));
    await app.type("SBI Liquid Fund - DIRECT");
    await app.realClick(page.getByRole("option", { name: SCHEME, exact: true }));
    await app.realClick(dayPart(one("input[type=date]")));
    await app.type(typed(from));
    await app.realClick(dayPart(page.locator("input[type=date]").nth(1)));
    await app.type(typed(to));
    const values = await page.locator("input[type=date]").evaluateAll((e) => e.map((x) => x.value));
    if (values.join() !== `${from},${to}`) fail(`setup: the date boxes hold ${values}, not ${from},${to}`);
    await app.realClick(one("button", { hasText: /^\s*go\s*$/i }));
    await page.getByText("NAV date").first().waitFor({ timeout: 30000 });
    await sleep(2000);
    await app.realClick(one('button[aria-label="Download Excel"]'));
    await app.waitText(/Downloaded a file/, 30000);
  },
  async check(entry, added) {
    const [from, to] = navRange(entry.name.match(/\d{14}$/)[0]);
    const file = added.find((f) => f.endsWith(".xlsx")) || fail("the run saved no .xlsx");
    const live = await navLive(from, to);
    const wrong = navWrong(sheetCells(file), live);
    if (wrong) fail(`${from} to ${to}: ${wrong}`);
    console.log(`  export holds the ${live.length} rows the site shows for ${from} to ${to}`);
  },
});
