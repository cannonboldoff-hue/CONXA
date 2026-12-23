// Medium MR1b: Salesforce, the lead field label "Phone" becomes "Phone number" (near match).
// Usage: node MR1b.mjs <cdpPort> [--runs-only]
// Needs Salesforce signed in on the Operations group page (record, test) AND under My applications (runs).
// Record, build, test, approve, one checked run; then this script renames the Lead field label "Phone" to "Phone number"
// (Setup > Rename Tabs and Labels, dev-edition test org only), runs unwatched and watched, and puts "Phone" back.
// Leads QA-MD-MR1b are deleted afterwards.
// 2026-12-23: the record half and the rename half each ran; not yet in one run since the last edit (Google signed out).
import { runMd, sleep, fail, Blocked } from "./md.mjs";
import { nearCase } from "./helpers.mjs";

const ORG = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com";
const LEADS = `https://${ORG}/lightning/o/Lead/list?filterName=AllOpenLeads`;
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const lead = (kind) => ({ name: `QA-MD-MR1b ${kind} ${stamp}`, company: `QA-MD-MR1b Co ${kind} ${stamp}`, phone: `+91 00000 ${String(stamp.slice(-4) + kind.length).padStart(5, "0")}` });
const values = (kind) => { const l = lead(kind); return [[/last.?name/i, l.name], [/company/i, l.company], [/phone/i, l.phone]]; };
const digits = (s) => s.replace(/\D/g, "");

let tool;
/** The rows of the lead list that hold `words`, as text. */
async function leadRows(page, words) {
  await page.goto(LEADS, { waitUntil: "domcontentloaded", timeout: 120000 });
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
// One line per lead of that name. The list shows no phone, so each record page is opened and read too.
const found = (words) => leads(async (page) => {
  const rows = await leadRows(page, words);
  const out = [];
  for (const href of await rows.locator('a[href*="/lightning/r/"]').filter({ hasText: words }).evaluateAll((l) => l.map((a) => a.href))) {
    await page.goto(href, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.getByText("Mark Status as Complete").locator("visible=true").first().waitFor({ timeout: 60000 });
    await page.getByRole("tab", { name: "Details" }).locator("visible=true").first().click({ timeout: 15000 });
    await sleep(5000);
    out.push((await page.locator("body").innerText()).replace(/\s+/g, " "));
  }
  return out;
});

const SETUP_LEAD = `https://${ORG.replace("lightning.force.com", "my.salesforce-setup.com")}/lightning/setup/RenameTab/page?address=%2F_ui%2Fcommon%2Fi18n%2FRenameTabStageManager%3Fid%3DLead%26l%3Den_US`;
// Renames only the Lead field label "Phone" in Setup > Rename Tabs and Labels (a dev-edition test org), and reads it back.
async function rename(broken) {
  const to = broken ? "Phone number" : "Phone";
  await leads(async (page) => {
    const open = async () => {
      // The classic setup frame sometimes does not draw its button: load again.
      for (let tries = 1; ; tries++) {
        await page.goto(SETUP_LEAD, { waitUntil: "domcontentloaded", timeout: 120000 });
        const frame = () => page.frames().find((f) => /_ui\/common\/i18n\/RenameTabStageManager/.test(f.url()) && !/lightning\/setup/.test(f.url()));
        for (let n = 0; n < 60 && !frame(); n++) await sleep(1000);
        const next = frame()?.locator('input[value="Next"], input[value=" Next "]').first();
        if (next && (await next.click({ timeout: 60000 }).then(() => true, () => false))) {
          const box = frame().locator('input[name="fphone_lead"]');
          await box.waitFor({ timeout: 60000 });
          return { frame, box };
        }
        if (tries === 3) fail("Salesforce's rename page did not show its Next button after three loads");
      }
    };
    let { frame, box } = await open();
    if ((await box.inputValue({ timeout: 30000 })) !== to) {
      await box.fill(to);
      await frame().locator('input[value=" Save "]').first().click();
      // Saving is done when the page with the box has gone; loading again before that throws the save away.
      await box.waitFor({ state: "detached", timeout: 120000 });
      await sleep(8000);
      ({ box } = await open());
    }
    const now = await box.inputValue({ timeout: 30000 });
    if (now !== to) fail(`the Lead field reads "${now}", not "${to}"`);
    console.log(`  Salesforce Lead field "Phone" now reads "${to}"`);
  });
}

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
      rename,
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
