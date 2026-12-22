// not replayed yet
// Medium MW3a: GitHub, one issue for every row of a spreadsheet. Usage: node MW3a.mjs <cdpPort> [--runs-only]
// Needs GitHub signed in on the Operations group page. Row 2 of fixtures/mw3a-issues.csv has no title: the list must be
// refused before anything runs, then run without it. The issues are deleted (or closed) afterwards.
import fs from "node:fs";
import { runMd, sleep, fail, Blocked } from "./md.mjs";
import { listFile, runList } from "./helpers.mjs";

const REPO = "kndemo9970/QA-EZ-F4-W7-20261219114150-run3"; // an existing test repository; never created or deleted here
const title = (stamp, n) => `QA-MD-MW3a ${n} ${stamp}`;
const body = (stamp, n) => `QA-MD-MW3a body ${n} ${stamp}`;
const FIND = `https://github.com/${REPO}/issues?q=${encodeURIComponent("is:issue QA-MD-MW3a")}`;

async function issues(page) {
  await page.goto(FIND);
  await sleep(6000);
  return page.locator(`main li a[href*="/${REPO}/issues/"]`).evaluateAll((as) => as.map((a) => ({ title: a.innerText.trim(), url: a.href })).filter((i) => i.title.startsWith("QA-MD-MW3a")));
}

await runMd({
  id: "MW3a",
  title: "issue per row",
  approvedName: "QA-MD-MW3a issue per row",
  choices: [/^Always this/i, /^Yes\b/i, "Different every time", /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/title/i, /description|body|markdown|comment/i],
  proof: "Add a comment", // only on the finished issue's page
  runs: 1,
  testInputs: (stamp) => [[/title/i, title(stamp, "test")], [/description|body|markdown|comment/i, body(stamp, "test")]],
  async record(app, stamp) {
    await app.address(`github.com/${REPO}/issues/new`);
    const page = app.recPage();
    if (!(await page.locator('meta[name="user-login"]').getAttribute("content"))) throw new Blocked("GitHub is signed out: sign in under the Operations group page, then run again");
    await app.realClick(page.getByRole("textbox", { name: /Add a title|^Title/i }).first());
    await app.type(title(stamp, "rec"));
    await app.realClick(page.locator('textarea[aria-label="Markdown value"], textarea[placeholder^="Type your description"]').first());
    await app.type(body(stamp, "rec"));
    await app.markVaries(title(stamp, "rec"));
    await app.realClick(page.locator('button[data-testid="create-issue-button"], button:has-text("Create")').filter({ hasText: /^\s*Create/ }).last());
    await app.markVaries(body(stamp, "rec"));
    await page.waitForURL(/\/issues\/\d+$/, { timeout: 60000 });
    console.log(`  issue (recording): ${page.url()}`);
    await sleep(3000);
  },
  async listRun(app, name, stamp) {
    const file = listFile("mw3a-issues.csv", stamp);
    const { ran } = await runList(app, { name, file, columns: [[/title/i, "Issue title"], [/description|body|markdown|comment/i, "Issue description"]], leftOut: [2], yes: true });
    const tab = await app.siteTab("Github", /github\.com/);
    try {
      const want = fs.readFileSync(file, "utf8").split(/\r?\n/).slice(1).map((l) => l.split(",")[0]).filter(Boolean);
      let made = [];
      for (let tries = 0; tries < 4 && made.length < want.length; tries++) { // the search index can lag
        made = (await issues(tab.page)).filter((i) => i.title.endsWith(stamp) && !/ (rec|test) /.test(i.title));
      }
      console.log(`  issues on the site for this list: ${made.map((i) => `${i.title} ${i.url}`).join(" | ")}`);
      if (made.map((i) => i.title).sort().join() !== [...want].sort().join()) fail(`the site shows [${made.map((i) => i.title)}], expected one each of [${want}]`);
      for (const i of made) {
        await tab.page.goto(i.url);
        await sleep(3000);
        const row = i.title.match(/row\d/)[0];
        if (!(await tab.page.locator("main").innerText()).includes(`QA-MD-MW3a body ${row} ${stamp}`)) fail(`${i.url} does not hold the body of ${row}`);
      }
    } finally {
      await tab.close();
    }
    return ran;
  },
  // Delete every QA-MD-MW3a issue in GitHub's own page; where GitHub asks for a password, close it instead.
  async cleanup(app) {
    const tab = await app.siteTab("Github", /github\.com/);
    const left = [];
    try {
      for (const i of await issues(tab.page)) {
        await tab.page.goto(i.url);
        await sleep(3000);
        try {
          await tab.page.locator("button:visible").filter({ hasText: /^\s*Delete issue\s*$/ }).first().click({ timeout: 10000 });
          await tab.page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click({ timeout: 10000 });
          await sleep(4000);
          if (/sessions|sudo/.test(tab.page.url())) throw new Error("GitHub asks for a password");
          console.log(`  deleted: ${i.title}`);
        } catch (e) {
          left.push(`${i.url} (${e.message.split("\n")[0]})`);
        }
      }
    } finally {
      await tab.close();
    }
    if (left.length) fail(`not deleted: ${left.join("; ")}`);
  },
});
