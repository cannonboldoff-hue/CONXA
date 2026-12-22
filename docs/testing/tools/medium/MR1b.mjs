// Changed 2026-12-20 after its last run: it now answers "No, just do it" (MD-18: a workflow that asks for a yes cannot
// be scheduled). Record it again (no flag) before the rename.
// Ran once 2026-12-20 up to the first run (record, build, test, approve), where it is BLOCKED: runs not signed in.
// Not replayed since; the lead check, the run and the --changed half have never run.
// Medium MR1b: Salesforce, the lead field label "Phone" becomes "Phone number" (near match).
// Usage: node MR1b.mjs <cdpPort> [--runs-only] [--changed]
// Needs Salesforce signed in on the Operations group page (record, test) AND under My applications (runs).
// First time: record, build, test, approve, one checked run (BLOCKED while runs are not signed in; then --runs-only).
// The rename is the OWNER's own edit (never made here): Setup > User Interface > Rename Tabs and Labels > Leads > Edit >
// Next > the standard field "Phone" becomes "Phone number" > Save. Then run with --changed, and put it back to "Phone".
// Leads QA-MD-MR1b are deleted afterwards.
import { runMd, sleep, fail, Blocked } from "./md.mjs";
import { nearCase } from "./helpers.mjs";

const ORG = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com";
const LEADS = `https://${ORG}/lightning/o/Lead/list?filterName=AllOpenLeads`;
if (process.argv.includes("--changed") && !process.argv.includes("--runs-only")) process.argv.push("--runs-only");
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const lead = (kind) => ({ name: `QA-MD-MR1b ${kind} ${stamp}`, company: `QA-MD-MR1b Co ${kind} ${stamp}`, phone: `+91 00000 ${String(stamp.slice(-4) + kind.length).padStart(5, "0")}` });
const values = (kind) => { const l = lead(kind); return [[/last.?name/i, l.name], [/company/i, l.company], [/phone/i, l.phone]]; };
const digits = (s) => s.replace(/\D/g, "");

let tool;
/** The rows of the lead list that hold `words`, as text. */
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
async function leads(work) {
  const tab = await tool.siteTab("Salesforce", /force\.com/);
  try {
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}
const found = (words) => leads(async (page) => (await (await leadRows(page, words)).allInnerTexts()).map((t) => t.replace(/\s+/g, " ")));

await runMd({
  id: "MR1b",
  title: "phone field renamed",
  approvedName: "QA-MD-MR1b phone field renamed",
  choices: ["No, just do it", /^Always this/i, /^Yes\b/i, "Different every time", /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/last name/i, /company/i, /phone/i],
  proof: "Mark Status as Complete", // only on the saved lead's page
  recovery: true,
  testInputs: () => values("test"),
  async record(app) {
    await app.address(`${ORG}/lightning/o/Lead/new`);
    const page = app.recPage();
    const l = lead("rec");
    const box = (field) => page.locator(`input[name="${field}"]`).locator("visible=true").first();
    await box("lastName").waitFor({ timeout: 60000 });
    await sleep(3000);
    await app.realClick(box("lastName"));
    await app.type(l.name);
    await app.realClick(box("Company"));
    await app.type(l.company);
    await app.realClick(box("Phone"));
    await app.type(l.phone);
    await app.markVaries(l.name);
    await app.markVaries(l.company);
    await app.realClick(page.locator('button[name="SaveEdit"]'));
    await app.markVaries(l.phone);
    for (let n = 0; n < 45 && /\/Lead\/new/.test(page.url()); n++) await sleep(1000);
    await sleep(8000);
    if (/\/Lead\/new/.test(page.url())) fail("setup: Save left the new-lead form open");
  },
  async listRun(app, name) {
    tool = app;
    return nearCase(app, name, {
      label: /"Phone"|name=.?Phone\b/,
      now: /Phone number/,
      inputs: values,
      async check(kind) {
        const l = lead(kind);
        const rows = await found(l.name);
        if (rows.length !== 1) fail(`${kind}: ${rows.length} leads named "${l.name}"`);
        if (!digits(rows[0]).includes(digits(l.phone))) fail(`${kind}: the lead does not hold the phone ${l.phone}: ${rows[0].slice(0, 200)}`);
        console.log(`  ${kind}: the lead is there with its phone`);
      },
      async untouched(kind) {
        const rows = await found(lead(kind).name);
        if (rows.length) fail(`${kind}: a lead was saved although the run did not finish`);
      },
      blocked: 'base workflow passed; the owner has not renamed "Phone" yet (WAITING-FOR-OWNER), then run with --changed',
    });
  },
  // Delete every QA-MD-MR1b lead from the list's own row menu.
  async cleanup(app) {
    tool = app;
    await leads(async (page) => {
      for (let n = 0; n < 12; n++) {
        const row = (await leadRows(page, "QA-MD-MR1b")).first();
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
      fail("leads are still there after 12 deletes");
    });
  },
});
