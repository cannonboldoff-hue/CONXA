// 2026-12-23: the record half and the rename half passed in two runs; not yet in one run (Google signed out).
// Medium MR1c: Jira Cloud, the custom field "QA-MD Story points" becomes "QA-MD Story point estimate" (near match).
// Usage: node MR1c.mjs <cdpPort> [--runs-only]
// The org has no "Story points" field, so the case uses its own number field "QA-MD Story points" on the Task work type of
// space KAN (made for this case on 2026-12-20). Needs Jira signed in on the Operations group page.
// After one checked base run this script renames that field to "QA-MD Story point estimate", runs unwatched (a
// schedule) and watched, and puts the name back.
// Tickets QA-MD-MR1c are deleted afterwards.
import { runMd, sleep, fail } from "./md.mjs";
import { nearCase } from "./helpers.mjs";

const SITE = "kirannandi010.atlassian.net";
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const ticket = (kind) => ({ title: `QA-MD-MR1c ${kind} ticket ${stamp}`, points: `9${stamp.slice(-3)}${kind.length}` });
const values = (kind) => [[/summary|title/i, ticket(kind).title], [/story.?point|number|customfield/i, ticket(kind).points]];

let tool;
async function withJira(work) {
  const tab = await tool.siteTab("Jira", /atlassian/);
  try {
    await tab.page.goto(`https://${SITE}/jira/for-you`, { waitUntil: "domcontentloaded", timeout: 90000 });
    await sleep(3000);
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}
const api = (page, url, method = "GET", data) => page.evaluate(async ([url, method, data]) => {
  const r = await fetch(url, { method, headers: { "X-Atlassian-Token": "no-check", ...(data && { "Content-Type": "application/json" }) }, body: data && JSON.stringify(data) });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}, [url, method, data]);

/** The field's id, and the recent QA-MD-MR1c tickets with their value in it. */
async function tickets(page) {
  const field = (await api(page, "/rest/api/3/field")).body.find((f) => /^QA-MD Story point/.test(f.name))?.id || fail("the field QA-MD Story points is gone from Jira");
  const found = (await api(page, `/rest/api/3/search/jql?jql=created%20%3E%3D%20-1d%20order%20by%20created%20desc&maxResults=100&fields=summary,${field}`)).body.issues;
  return found.filter((i) => i.fields.summary.startsWith("QA-MD-MR1c")).map((i) => ({ key: i.key, title: i.fields.summary, points: i.fields[field] }));
}

// Renames only this case's own number field on Task's field settings (team-managed: Jira's field API answers 404),
// and reads the name back over the API.
async function rename(broken) {
  const to = broken ? "QA-MD Story point estimate" : "QA-MD Story points";
  await withJira(async (page) => {
    const mine = async () => (await api(page, "/rest/api/3/field")).body.filter((f) => /^QA-MD Story point/.test(f.name));
    const [field, ...more] = await mine();
    if (!field || more.length) fail(`expected one QA-MD Story point field, found ${more.length + (field ? 1 : 0)}`);
    if (field.name !== to) {
      await page.goto(`https://${SITE}/jira/software/projects/KAN/settings/issuetypes/10008`, { waitUntil: "domcontentloaded", timeout: 90000 });
      await page.getByText(field.name, { exact: true }).locator("visible=true").first().waitFor({ timeout: 60000 });
      await sleep(3000);
      // The "open" chevron takes no synthetic mouse click; the button itself does.
      await page.evaluate((name) => [...document.querySelectorAll("button")].find((b) => b.innerText.includes(`${name} - Open field configuration`))?.click(), field.name);
      const box = page.locator('input[name="field-name"]').locator("visible=true").first();
      await box.fill(to, { timeout: 30000 });
      await box.press("Tab");
      await sleep(1000);
      await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Save changes")?.click());
      await sleep(8000);
    }
    const now = (await mine())[0]?.name;
    if (now !== to) fail(`the field reads "${now}", not "${to}"`);
    console.log(`  Jira field ${field.id} now reads "${to}"`);
  });
}

await runMd({
  id: "MR1c",
  title: "story points renamed",
  approvedName: "QA-MD-MR1c story points renamed",
  choices: [/^Always this/i, /^I give the full title/i,"No, just do it", /^Stop and (tell me|report)/i, /^Stop and show an error/i, /^No, that only happened once/i, /^No, always/i, /^Stop\b/i],
  prefilled: [/^Space: always/i],
  vary: [/summary|title/i, /story.?point/i],
  proof: "Created Task",
  recovery: true,
  testInputs: () => values("test"),
  async record(app) {
    await app.address(`${SITE}/jira/for-you`);
    const page = app.recPage();
    await app.realClick(page.getByRole("button", { name: /^Create$/ }).first());
    const dialog = page.locator('[role="dialog"]').first();
    await dialog.locator("#summary-field").waitFor({ timeout: 45000 });
    await sleep(3000);
    const space = await dialog.locator('button[aria-label^="Space:"]').getAttribute("aria-label");
    if (!space.includes("(KAN)")) fail(`setup: the Create dialog starts on "${space}", not on KAN`);
    const l = ticket("rec");
    await app.realClick(dialog.locator("#summary-field"));
    await app.type(l.title);
    // The number field is a small button on the dialog; its box opens on the press.
    await app.realClick(dialog.locator('[data-testid$="number-field.number-trigger"]').filter({ hasText: /^QA-MD Story points$/ }));
    await page.locator('input[type="number"]:visible').waitFor({ timeout: 15000 });
    await app.type(l.points);
    await app.key("{ENTER}");
    await app.markVaries(l.title);
    await app.realClick(dialog.locator('[data-testid="issue-create-modernised.ui.footer.create-button"]'));
    await app.markVaries(l.points);
    await dialog.waitFor({ state: "hidden", timeout: 45000 });
    await sleep(3000);
  },
  async listRun(app, name) {
    tool = app;
    return nearCase(app, name, {
      label: /Story points/,
      now: /Story point estimate/,
      inputs: values,
      async check(kind) {
        const want = ticket(kind);
        await withJira(async (page) => {
          let found = [];
          for (let tries = 0; tries < 6 && !found.length; tries++) {
            await sleep(3000); // Jira's search lags a little
            found = (await tickets(page)).filter((i) => i.title === want.title);
          }
          if (found.length !== 1) fail(`${kind}: ${found.length} tickets titled "${want.title}"`);
          if (String(found[0].points) !== want.points) fail(`${kind}: ${found[0].key} holds ${found[0].points}, not ${want.points}`);
          console.log(`  ${kind}: ${found[0].key} is there with ${found[0].points} in the field`);
        });
      },
      async untouched(kind) {
        await sleep(15000); // a ticket made just now is not in the search at once
        await withJira(async (page) => {
          if ((await tickets(page)).some((i) => i.title === ticket(kind).title)) fail(`${kind}: a ticket was made although the run did not finish`);
        });
      },
      rename,
    });
  },
  async cleanup(app) {
    tool = app;
    await withJira(async (page) => {
      await sleep(5000);
      for (const i of await tickets(page)) console.log(`  delete ${i.key} "${i.title}" -> ${(await api(page, `/rest/api/3/issue/${i.key}`, "DELETE")).status}`);
    });
  },
});
