// Base half replayed 2026-12-20 (full once, then --runs-only). The --changed half has NOT run on the real label.
// Medium MR2c: GitHub, the label "good first issue" becomes "good-first-issue", run unwatched (on a schedule).
// Usage: node MR2c.mjs <cdpPort> [--runs-only] [--changed]
// Without --changed: record, build, test, approve, one checked scheduled run, one checked watched run, then BLOCKED.
// The rename is the OWNER's own edit (never made here): open the repository's Labels page, "Edit" on "QA-MD-good first issue", name it
// "QA-MD-good-first-issue", "Save changes". Then run with --changed, and put it back afterwards.
// Read only: on issue #24 it presses the label in the side panel, which lists the issues with that label. The label and
// the issue exist already. Not the Labels page (its list did not load in two tests, MD-19), and not the issues list
// (its search box was recorded as typing, MD-01, and the run then needed a recovery step).
// NOT checked: the alert. A scheduled run that fails shows a Windows notification and writes nothing about it.
import { runMd, sleep, fail, assertNoAi } from "./md.mjs";
import { nearCase, runScheduled } from "./helpers.mjs";

const REPO = "github.com/kndemo9970/QA-EZ-F4-W7-20261219114150-run3";
const ISSUE_PAGE = `${REPO}/issues/24`;
const OLD = "QA-MD-good first issue", NEW = "QA-MD-good-first-issue";
const ISSUE = "QA-MD-MR2c labelled issue";
const changed = process.argv.includes("--changed");
if (changed && !process.argv.includes("--runs-only")) process.argv.push("--runs-only");

await runMd({
  id: "MR2c",
  title: "issue label renamed",
  approvedName: "QA-MD-MR2c issue label renamed",
  choices: ["No, just do it", /^Always this/i, /^Yes\b/i, "Different every time", /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [],
  proof: ISSUE,
  recovery: true,
  async record(app) {
    await app.address(ISSUE_PAGE);
    const page = app.recPage();
    await app.realClick(page.getByRole("link", { name: OLD }).locator("visible=true").first());
    await page.waitForURL(/label/, { timeout: 30000 });
  },
  async listRun(app, name) {
    // The run proves itself by the workflow's agreed check (the issue's title); a read-only run leaves nothing to undo.
    const spec = {
      label: /good first issue/,
      now: /good-first-issue/,
      inputs: () => [],
      async check(kind) { console.log(`  ${kind}: finished, the labelled issue was on screen`); },
      async untouched(kind) { console.log(`  ${kind}: stopped; the workflow only reads, so there is nothing to check on the site`); },
    };
    // The unwatched path, proven on the unchanged label before the rename, so a later stop is the rename's doing.
    if (!changed) {
      const since = Date.now();
      const entry = await runScheduled(app, name, []);
      if (!entry.ok) fail(`the scheduled run did not finish: ${entry.message.slice(0, 300)}`);
      console.log("  scheduled run before the rename: finished");
      await sleep(2000);
      assertNoAi(name, since, 1);
    }
    return nearCase(app, name, { ...spec, blocked: 'base workflow passed; the owner has not renamed the label yet (WAITING-FOR-OWNER), then run with --changed' });
  },
});
