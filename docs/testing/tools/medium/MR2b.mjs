// Medium MR2b: Salesforce, the opportunity stage "Prospecting" becomes "Prospecting (new)" (near match).
// Usage: node MR2b.mjs <cdpPort> [--runs-only]   |   node MR2b.mjs <cdpPort> --putback (only restore the org, after a stopped run)
// Needs Salesforce signed in on the Operations group page (record, test) AND under My applications (runs).
// Record, build, test, approve, one checked run; then this script makes the change in Setup (dev-edition test org only):
// a standard stage's name cannot be edited there, so it adds the value "Prospecting (new)" and deactivates
// "Prospecting", runs unwatched and watched, then activates "Prospecting" again and deletes the added value.
// Opportunities QA-MD-MR2b are deleted afterwards.
import { runMd, sleep, fail, Blocked, connect } from "./md.mjs";
import { nearCase } from "./helpers.mjs";

const ORG = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com";
const LIST = `https://${ORG}/lightning/o/Opportunity/list?filterName=AllOpportunities`;
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
let stage = "Prospecting"; // what the org offers now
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
// After Setup work the first Close press has left the tab open (seen 2026-12-24, cause unknown): press again.
// A tab left open hides "Builder", so the put-back that follows a failure could not open the site.
const closeTab = (tab) => tab.close().catch(async (e) => {
  console.log(`  the tab did not close (${e.message.split("\n")[0]}): pressing Close again`);
  const close = tool.studio.locator("button:visible").filter({ hasText: /^Close$/ }).last();
  if (await close.isVisible().catch(() => false)) await close.click();
  await sleep(5000);
  if (!tab.page.isClosed() && tool.browser.contexts().flatMap((c) => c.pages()).includes(tab.page)) throw e;
});
async function deals(work) {
  const tab = await tool.siteTab("Salesforce", /force\.com/);
  let result;
  try {
    result = await work(tab.page);
  } catch (e) {
    await tab.page.goto(LIST).catch(() => {}); // a Setup page keeps the tab from closing
    await closeTab(tab).catch(() => {}); // its error would hide the real one
    throw e;
  }
  await closeTab(tab);
  return result;
}
const SETUP_STAGE = `https://${ORG.replace("lightning.force.com", "my.salesforce-setup.com")}/lightning/setup/ObjectManager/Opportunity/FieldsAndRelationships/StageName/view`;
/** The classic frame holding the stage list (it sometimes does not draw: load again). */
async function stageList(page) {
  for (let tries = 1; tries <= 3; tries++) {
    await page.goto(SETUP_STAGE, { waitUntil: "domcontentloaded", timeout: 120000 });
    for (let n = 0; n < 60; n++) {
      for (const f of page.frames()) if (await f.locator('input[onclick*="OpportunityStageEditPage"]').count().catch(() => 0)) {
        // The button draws before the rows: "Inactive Values" is the table after the last row.
        await f.getByText("Inactive Values").first().waitFor({ timeout: 60000 });
        return f;
      }
      await sleep(1000);
    }
  }
  return fail("Salesforce's stage list did not load after three tries");
}
const row = (f, label) => f.locator("tr").filter({ has: f.locator(`:text-is("${label}")`) }).filter({ has: f.locator("a") }).last();
const offers = async (f, label, action) => (await row(f, label).getByRole("link", { name: action, exact: true }).count()) > 0;
/** Presses a row's action and whatever confirmation page follows it. */
async function act(page, f, label, action) {
  await row(f, label).getByRole("link", { name: action, exact: true }).click({ timeout: 30000 });
  await sleep(10000);
  // Delete shows a "replace with" page first; Activate and Deactivate finish by themselves.
  let del; // the "replace with" page can be slow to draw
  for (let n = 0; action === "Del" && n < 60 && !(del = page.frames().find((x) => /picklist_masterdelete/.test(x.url()))); n++) await sleep(1000);
  if (action === "Del" && !del) fail("the replace-with page did not show: the stage was not deleted");
  if (action === "Del") {
    await del.locator('select[name="p13"]').selectOption({ label: "Prospecting" });
    await del.locator('input[type="submit"][name="delID"]').click();
    await sleep(15000);
  }
  console.log(`  Salesforce stage "${label}": ${action}`);
}

/** broken: "Prospecting (new)" is offered and "Prospecting" is not. Otherwise the org is as it was. */
async function rename(broken) {
  const OLD = "Prospecting", NEW = "Prospecting (new)";
  stage = broken ? NEW : OLD;
  await deals(async (page) => {
    page.on("dialog", (d) => d.accept().catch(() => {}));
    let f = await stageList(page);
    if (broken) {
      if (!(await offers(f, NEW, "Deactivate"))) {
        await f.locator('input[onclick*="OpportunityStageEditPage"]').first().click();
        let edit; // slow to draw, like the delete page
        for (let n = 0; n < 60 && !(edit = page.frames().find((x) => /\/p\/opp\/OpportunityStageEditPage/.test(x.url()))); n++) await sleep(1000);
        if (!edit) fail("no new-stage page");
        await edit.locator('input[name="p1"]').fill(NEW);
        await edit.locator('input[name="p10"]').fill("10");
        await edit.locator('input[name="save"]').first().click();
        await sleep(10000);
        console.log(`  Salesforce stage "${NEW}": added`);
        f = await stageList(page);
      }
      if (await offers(f, OLD, "Deactivate")) await act(page, f, OLD, "Deactivate");
      // Salesforce can still show the old list for a while after a press: read it a few times.
      for (let n = 0; ; n++) {
        f = await stageList(page);
        const [has, still] = [await offers(f, NEW, "Deactivate"), await offers(f, OLD, "Deactivate")];
        if (has && !still) break;
        if (n === 4) fail(`the stage was not replaced: "${NEW}" active ${has}, "${OLD}" active ${still}`);
        await sleep(10000);
      }
    } else {
      if (await offers(f, OLD, "Activate")) await act(page, f, OLD, "Activate");
      f = await stageList(page);
      if (await offers(f, NEW, "Del")) await act(page, f, NEW, "Del");
      for (let n = 0; ; n++) {
        f = await stageList(page);
        const [has, still] = [await offers(f, OLD, "Deactivate"), await offers(f, NEW, "Deactivate")];
        if (has && !still) break;
        if (n === 4) fail(`THE ORG WAS NOT PUT BACK ("${OLD}" active ${has}, "${NEW}" active ${still}): check Opportunity > Stage in Setup`);
        await sleep(10000);
      }
    }
    console.log(`  Salesforce now offers "${stage}"`);
    await page.goto(LIST).catch(() => {}); // the tab would not close from a Setup page, or from a blank one
    await sleep(5000);
  });
}

const found = (words) => deals(async (page) => (await (await dealRows(page, words)).allInnerTexts()).map((t) => t.replace(/\s+/g, " ")));

/**
 * Waits until the target is really on top. A Salesforce advert ("Try the new Field Service Setup") can open late over the
 * form and takes the mouse (2026-12-24); it is closed by a script click, which the build drops.
 */
async function uncovered(page, target) {
  for (let n = 0; n < 60; n++) {
    const advert = page.getByRole("button", { name: "Dismiss" }).locator("visible=true").first();
    if (await advert.count()) await advert.evaluate((el) => el.click()).catch(() => {});
    else if (await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      let root = document, at;
      for (;;) {
        const next = root.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (!next || next === at) break;
        at = next;
        if (!at.shadowRoot) break;
        root = at.shadowRoot;
      }
      return el === at || el.contains(at);
    }).catch(() => false)) return target;
    await sleep(1000);
  }
  return fail("setup: something on the page is covering the field");
}

const spec = {
  id: "MR2b",
  title: "opportunity stage renamed",
  approvedName: "QA-MD-MR2b opportunity stage renamed",
  choices: ["No, just do it", /^No, go ahead without asking/i, "Always the same date", "The same date every time", /^Always this/i, /^Yes\b/i, "Different every time", /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/name/i],
  proof: "Mark Stage as Complete", // only on the saved opportunity's page
  recovery: true,
  testWait: 600000, // MD-47: on a busy computer the start alone took over 5 minutes
  testInputs: () => values("test"),
  async record(app) {
    await app.address(`${ORG}/lightning/o/Opportunity/new`);
    const page = app.recPage();
    const box = (field) => page.locator(`input[name="${field}"]`).locator("visible=true").first();
    await box("Name").waitFor({ timeout: 60000 });
    await sleep(15000); // the advert opens some seconds after the form
    await app.realClick(await uncovered(page, box("Name")));
    await app.type(deal("rec"));
    if ((await box("Name").inputValue()) !== deal("rec")) fail("setup: the name did not reach its box");
    // The box says which date format this org reads ("Format: 12/31/2024").
    const hint = (await page.locator("body").innerText()).match(/Format:\s*(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}/);
    await app.realClick(await uncovered(page, box("CloseDate")));
    await app.type(hint && Number(hint[1]) > 12 ? "28/12/2026" : "12/28/2026");
    await app.markVaries(deal("rec"));
    await app.realClick(await uncovered(page, page.getByRole("combobox", { name: "Stage" }).first()));
    await sleep(1500);
    await app.realClick(page.getByRole("option", { name: "Prospecting", exact: true }).first());
    await app.realClick(await uncovered(page, page.locator('button[name="SaveEdit"]')));
    for (let n = 0; n < 45 && /\/Opportunity\/new/.test(page.url()); n++) await sleep(1000);
    await sleep(8000);
    if (/\/Opportunity\/new/.test(page.url())) fail("setup: Save left the new-opportunity form open");
  },
  async listRun(app, name) {
    tool = app;
    return nearCase(app, name, {
      label: /Prospecting/,
      step: 6, // "choose the stage" (select_option): step 7 of the recording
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
      rename,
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
};

if (process.argv.includes("--putback")) {
  const app = await connect(process.argv[2]);
  tool = app;
  try {
    await rename(false);
    await spec.cleanup(app);
    console.log("  put back");
  } finally {
    await app.browser.close().catch(() => {});
  }
} else await runMd(spec);
