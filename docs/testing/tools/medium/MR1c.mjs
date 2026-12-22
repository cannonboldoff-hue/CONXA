// Not replayed. Ran once 2026-12-20 up to the test, where it stops: product bug MD-16 (the number box is named after its own value,
// so the built step types "{{92323}}"). Nothing after the test has run.
// Medium MR1c: Jira Cloud, the custom field "QA-MD Story points" becomes "QA-MD Story point estimate" (near match).
// Usage: node MR1c.mjs <cdpPort> [--runs-only] [--changed]
// The org has no "Story points" field, so the case uses its own number field "QA-MD Story points" on the Task work type of
// space KAN (made for this case on 2026-12-20). Needs Jira signed in on the Operations group page.
// The rename is the OWNER's own edit (never made here): space KAN > Space settings > Work types > Task > click the field
// "QA-MD Story points" > Name: "QA-MD Story point estimate" > Save changes. Then run with --changed, and put it back.
// Tickets QA-MD-MR1c are deleted afterwards.
import { runMd, sleep, fail } from "./md.mjs";
import { nearCase } from "./helpers.mjs";

const SITE = "kirannandi010.atlassian.net";
if (process.argv.includes("--changed") && !process.argv.includes("--runs-only")) process.argv.push("--runs-only");
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const ticket = (kind) => ({ title: `QA-MD-MR1c ${kind} ticket ${stamp}`, points: `9${stamp.slice(-3)}${kind.length}` });
const values = (kind) => [[/summary|title/i, ticket(kind).title], [/story.?point|number|customfield/i, ticket(kind).points]];

let tool;
async function withJira(work) {
  const tab = await tool.siteTab("Jira", /atlassian/);
  try {
    await tab.page.goto(`https://${SITE}/jira/for-you`);
    await sleep(3000);
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}
const api = (page, url, method = "GET") => page.evaluate(async ([url, method]) => {
  const r = await fetch(url, { method, headers: { "X-Atlassian-Token": "no-check" } });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}, [url, method]);

/** The field's id, and the recent QA-MD-MR1c tickets with their value in it. */
async function tickets(page) {
  const field = (await api(page, "/rest/api/3/field")).body.find((f) => /^QA-MD Story point/.test(f.name))?.id || fail("the field QA-MD Story points is gone from Jira");
  const found = (await api(page, `/rest/api/3/search/jql?jql=created%20%3E%3D%20-1d%20order%20by%20created%20desc&maxResults=100&fields=summary,${field}`)).body.issues;
  return found.filter((i) => i.fields.summary.startsWith("QA-MD-MR1c")).map((i) => ({ key: i.key, title: i.fields.summary, points: i.fields[field] }));
}

await runMd({
  id: "MR1c",
  title: "story points renamed",
  approvedName: "QA-MD-MR1c story points renamed",
  choices: [/^Always this/i, "No, just do it", /^Stop and (tell me|report)/i, /^Stop and show an error/i, /^No, that only happened once/i, /^No, always/i, /^Stop\b/i],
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
      blocked: 'base workflow passed; the owner has not renamed "QA-MD Story points" yet (WAITING-FOR-OWNER), then run with --changed',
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
