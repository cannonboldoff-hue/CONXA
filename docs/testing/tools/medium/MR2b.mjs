// not replayed yet
// It ran once 2026-12-20 up to the first run (record, build, test, approve), where it is BLOCKED: runs are not signed in
// to Salesforce. The run, the opportunity check after a run and the --changed half have never run.
// Medium MR2b: Salesforce, the opportunity stage "Prospecting" becomes "Prospecting (new)" (near match).
// Usage: node MR2b.mjs <cdpPort> [--runs-only] [--changed]
// Needs Salesforce signed in on the Operations group page (record, test) AND under My applications (runs).
// First time: record, build, test, approve, one checked run (BLOCKED while runs are not signed in; then --runs-only).
// The rename is the OWNER's own edit (never made here): see WAITING-FOR-OWNER.md. Then run with --changed, and put it
// back. Opportunities QA-MD-MR2b are deleted afterwards.
import { runMd, sleep, fail, Blocked } from "./md.mjs";
import { nearCase } from "./helpers.mjs";

const ORG = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com";
const LIST = `https://${ORG}/lightning/o/Opportunity/list?filterName=AllOpportunities`;
const changed = process.argv.includes("--changed");
if (changed && !process.argv.includes("--runs-only")) process.argv.push("--runs-only");
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const stage = changed ? "Prospecting (new)" : "Prospecting";
const deal = (kind) => `QA-MD-MR2b ${kind} ${stamp}`;
const values = (kind) => [[/name/i, deal(kind)]];

let tool;
/** The rows of the opportunity list that hold `words`. */
async function dealRows(page, words) {
  await page.goto(LIST);
  const box = page.getByPlaceholder("Search this list...");
  await box.waitFor({ timeout: 45000 });
  if (await page.locator('input[type="password"]').count()) throw new Blocked("Salesforce is signed out");
  await box.fill(words);
  await box.press("Enter");
  await sleep(8000);
  return page.locator("table tbody tr:visible").filter({ hasText: words });
}
async function deals(work) {
  const tab = await tool.siteTab("Salesforce", /force\.com/);
  try {
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}
const found = (words) => deals(async (page) => (await (await dealRows(page, words)).allInnerTexts()).map((t) => t.replace(/\s+/g, " ")));

await runMd({
  id: "MR2b",
  title: "opportunity stage renamed",
  approvedName: "QA-MD-MR2b opportunity stage renamed",
  choices: ["No, just do it", /^Always this/i, /^Yes\b/i, "Different every time", /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/name/i],
  proof: "Mark Stage as Complete", // only on the saved opportunity's page
  recovery: true,
  testInputs: () => values("test"),
  async record(app) {
    await app.address(`${ORG}/lightning/o/Opportunity/new`);
    const page = app.recPage();
    const box = (field) => page.locator(`input[name="${field}"]`).locator("visible=true").first();
    await box("Name").waitFor({ timeout: 60000 });
    await sleep(3000);
    await app.realClick(box("Name"));
    await app.type(deal("rec"));
    // The box says which date format this org reads ("Format: 12/31/2024").
    const hint = (await page.locator("body").innerText()).match(/Format:\s*(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}/);
    await app.realClick(box("CloseDate"));
    await app.type(hint && Number(hint[1]) > 12 ? "28/12/2026" : "12/28/2026");
    await app.markVaries(deal("rec"));
    await app.realClick(page.getByRole("combobox", { name: "Stage" }).first());
    await sleep(1500);
    await app.realClick(page.getByRole("option", { name: "Prospecting", exact: true }).first());
    await app.realClick(page.locator('button[name="SaveEdit"]'));
    for (let n = 0; n < 45 && /\/Opportunity\/new/.test(page.url()); n++) await sleep(1000);
    await sleep(8000);
    if (/\/Opportunity\/new/.test(page.url())) fail("setup: Save left the new-opportunity form open");
  },
  async listRun(app, name) {
    tool = app;
    return nearCase(app, name, {
      label: /Prospecting/,
      now: /Prospecting \(new\)/,
      inputs: values,
      async check(kind) {
        const rows = await found(deal(kind));
        if (rows.length !== 1) fail(`${kind}: ${rows.length} opportunities named "${deal(kind)}"`);
        if (!rows[0].includes(stage)) fail(`${kind}: the opportunity is not at "${stage}": ${rows[0].slice(0, 200)}`);
        console.log(`  ${kind}: the opportunity is there at "${stage}"`);
      },
      async untouched(kind) {
        if ((await found(deal(kind))).length) fail(`${kind}: an opportunity was saved although the run did not finish`);
      },
      blocked: 'base workflow passed; the owner has not renamed "Prospecting" yet (WAITING-FOR-OWNER), then run with --changed',
    });
  },
  // Delete every QA-MD-MR2b opportunity from the list's own row menu.
  async cleanup(app) {
    tool = app;
    await deals(async (page) => {
      for (let n = 0; n < 12; n++) {
        const row = (await dealRows(page, "QA-MD-MR2b")).first();
        if (!(await row.count())) return;
        const said = (await row.innerText()).replace(/\s+/g, " ").slice(0, 120);
        await row.getByRole("button", { name: /show (more )?actions/i }).click({ timeout: 15000 });
        await sleep(1500);
        await page.getByRole("menuitem", { name: "Delete" }).click({ timeout: 15000 });
        await sleep(1500);
        await page.getByRole("button", { name: "Delete", exact: true }).locator("visible=true").last().click({ timeout: 15000 });
        await sleep(5000);
        console.log(`  deleted: ${said}`);
      }
      fail("opportunities are still there after 12 deletes");
    });
  },
});
