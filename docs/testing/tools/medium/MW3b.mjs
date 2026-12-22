// not replayed yet
// Medium MW3b: Salesforce, one lead for every row of a spreadsheet. Usage: node MW3b.mjs <cdpPort> [--runs-only]
// Needs Salesforce signed in on the Operations group page. In fixtures/mw3b-leads.csv row 2 has no company (refused before
// anything runs) and row 3 has a bad email (Salesforce refuses it while running; row 4 must still be made).
// The leads are deleted afterwards.
import { runMd, sleep, fail, Blocked } from "./md.mjs";
import { listFile, runList } from "./helpers.mjs";

const ORG = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com";
const LEADS = `https://${ORG}/lightning/o/Lead/list?filterName=AllOpenLeads`;
const lead = (stamp, n) => [`QA-MD-MW3b ${n} ${stamp}`, `QA-MD-MW3b Co ${n} ${stamp}`, `${n}${stamp}@example.com`];

/** The rows of the lead list that hold `words`, as page locators. */
async function leadRows(page, words) {
  await page.goto(LEADS);
  const box = page.getByPlaceholder("Search this list...");
  await box.waitFor({ timeout: 45000 });
  if (await page.locator('input[type="password"]').count()) throw new Blocked("Salesforce is signed out");
  await box.fill(words);
  await box.press("Enter");
  await sleep(8000);
  return page.locator("table tbody tr:visible").filter({ hasText: words });
}

await runMd({
  id: "MW3b",
  title: "lead per row",
  approvedName: "QA-MD-MW3b lead per row",
  choices: [/^Always this/i, /^Yes\b/i, "Different every time", /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/last name/i, /company/i, /e-?mail|example/i],
  proof: "Mark Status as Complete", // only on the saved lead's page
  runs: 1,
  testInputs: (stamp) => { const [n, c, e] = lead(stamp, "test"); return [[/last.?name/i, n], [/company/i, c], [/e-?mail|example/i, e]]; },
  async record(app, stamp) {
    await app.address(`${ORG}/lightning/o/Lead/new`);
    const page = app.recPage();
    const [name, company, email] = lead(stamp, "rec");
    const box = (field) => page.locator(`input[name="${field}"]`).locator("visible=true").first();
    await box("lastName").waitFor({ timeout: 60000 });
    await sleep(3000);
    await app.realClick(box("lastName"));
    await app.type(name);
    await app.realClick(box("Company"));
    await app.type(company);
    await app.realClick(box("Email"));
    await app.type(email);
    await app.markVaries(name);
    await app.markVaries(company);
    await app.realClick(page.locator('button[name="SaveEdit"]'));
    await app.markVaries(email);
    for (let n = 0; n < 45 && /\/Lead\/new/.test(page.url()); n++) await sleep(1000);
    await sleep(8000);
    console.log(`  after Save (recording): ${page.url()} "${(await page.locator("body").innerText()).includes("Mark Status as Complete") ? "lead page" : "no lead page"}"`);
    if (/\/Lead\/new/.test(page.url())) fail("setup: Save left the new-lead form open");
  },
  async listRun(app, name, stamp) {
    const file = listFile("mw3b-leads.csv", stamp);
    const { journal, ran } = await runList(app, { name, file, columns: [[/last.?name/i, "Last name"], [/company/i, "Company"], [/e-?mail|example/i, "Email"]], leftOut: [2], yes: true });
    const tab = await app.siteTab("Salesforce", /force\.com/);
    try {
      const rows = await leadRows(tab.page, stamp);
      const made = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
      console.log(`  leads on the site for this list: ${made.join(" | ")}`);
      for (const [row, want] of [["row1", 1], ["row2", 0], ["row3", 0], ["row4", 1]]) {
        const got = made.filter((t) => t.includes(`MW3b ${row} ${stamp}`)).length;
        if (got !== want) fail(`the site shows ${got} leads for ${row}, expected ${want}`);
      }
    } finally {
      await tab.close();
    }
    if (journal.rows[3].state !== "failed") fail(`the row with the bad email reads ${journal.rows[3].state}`);
    return ran;
  },
  recovery: true, // the refused row may retry without AI
  // Delete every QA-MD-MW3b lead from the list's own row menu.
  async cleanup(app) {
    const tab = await app.siteTab("Salesforce", /force\.com/);
    try {
      for (let n = 0; n < 12; n++) {
        const row = (await leadRows(tab.page, "QA-MD-MW3b")).first();
        if (!(await row.count())) return;
        const said = (await row.innerText()).replace(/\s+/g, " ").slice(0, 80);
        await row.getByRole("button", { name: /show (more )?actions/i }).click({ timeout: 15000 });
        await tab.page.getByRole("menuitem", { name: "Delete" }).click({ timeout: 15000 });
        await tab.page.getByRole("button", { name: "Delete", exact: true }).locator("visible=true").last().click({ timeout: 15000 });
        await sleep(5000);
        console.log(`  deleted: ${said}`);
      }
      fail("leads are still there after 12 deletes");
    } finally {
      await tab.close();
    }
  },
});
