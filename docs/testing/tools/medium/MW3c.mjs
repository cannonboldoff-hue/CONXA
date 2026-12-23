// Runs replayed 2026-12-23 (--runs-only, PASS). A full pass failed the same night on product bug MD-24 (a wrong number).
// Medium MW3c: GitHub, the star count of every repository in a list. Usage: node MW3c.mjs <cdpPort> [--runs-only]
// Read only. Row 2 of fixtures/mw3c-repos.csv names a repository that does not exist: that row must fail and the rows
// after it must still run.
import { runMd, sleep, fail, download, Blocked } from "./md.mjs";
import { listFile, runList, rowNumber } from "./helpers.mjs";

const OWNER = "octocat"; // GitHub's public demo account: small, stable star counts shown in full
const RECORDED = "linguist";
const stars = async (repo) => {
  const html = (await download(`https://github.com/${OWNER}/${repo}`)).body.toString();
  const got = (html.match(/"stargazerCount":(\d+)/) || html.match(/id="repo-stars-counter-star"[^>]*title="([\d,]+)"/))?.[1] ?? fail(`no star count on the page of ${repo}`);
  return Number(got.replace(/,/g, ""));
};

await runMd({
  id: "MW3c",
  title: "stars per repository",
  approvedName: "QA-MD-MW3c stars per repository",
  choices: [/\bdifferent\b.*\b(each|every) time/i, /^Show it back to me/, /^Bring the value back/i, /^Report .*back/i, /^Show /, /^Different every time/, "Yes, show it", "Just report it back", /^Yes, it is always there/, /^It is the value I need/, /^Stop and show an error/i, /^Stop\b/i, /^No, always/i, /^No, that only happened once/i, /^No, just go ahead/i],
  vary: [new RegExp(RECORDED), /repositor/i],
  proof: "watching", // only on a repository page
  untick: true,
  runs: 1,
  testInputs: () => [[/repository/i, "git-consortium"]],
  async record(app) {
    await app.address(`github.com/${OWNER}?tab=repositories`);
    const page = app.recPage();
    await app.realClick(page.locator("#your-repos-filter"));
    await app.type(RECORDED);
    const typed = await page.locator("#your-repos-filter").inputValue();
    if (typed !== RECORDED) throw new Blocked(`the keyboard sent stray keys ("${typed}"): run again when it is quiet`);
    const link = page.locator(`#user-repositories-list a[href="/${OWNER}/${RECORDED}"]`);
    await link.waitFor({ timeout: 30000 });
    await sleep(3000);
    await app.realClick(link);
    const read = page.getByText(/^\d[\d,]* stars$/).locator("visible=true").first(); // the About box
    await read.waitFor({ timeout: 30000 });
    await sleep(3000);
    await app.button("Capture a value").click();
    await app.realClick(read);
    await app.waitText(/Will read “/, 30000);
  },
  recovery: true, // the missing repository's row may retry without AI
  async listRun(app, name, stamp) {
    const file = listFile("mw3c-repos.csv", stamp);
    const { journal, ran } = await runList(app, { name, file, columns: [[/repositor/i, "Repository name"], [/profile|user|owner/i, "Owner", "if-asked"]] });
    const repos = ["git-consortium", null, "boysenberry-repo-1", "octocat.github.io"];
    for (const [i, repo] of repos.entries()) {
      const row = journal.rows[i + 1];
      if (!repo) {
        if (row.state !== "failed") fail(`the repository that does not exist reads ${row.state}: ${row.details}`);
        continue;
      }
      if (row.state !== "done") fail(`row ${i + 1} (${repo}) reads ${row.state}: ${row.details}`);
      const live = await stars(repo), read = rowNumber(row.details);
      if (read === null || Math.abs(read - live) > (/\dk\b/.test(row.details) ? 53 : 3)) fail(`${repo}: the run read "${row.details}", the site shows ${live} stars`);
      console.log(`  ${repo}: read ${read}, the site shows ${live}`);
    }
    await sleep(1000);
    return ran;
  },
});
