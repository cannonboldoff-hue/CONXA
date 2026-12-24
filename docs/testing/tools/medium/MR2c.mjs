// not replayed yet
// Medium MR2c: GitHub, the label "good first issue" becomes "good-first-issue", run unwatched (on a schedule).
// Usage: node MR2c.mjs <cdpPort> [--runs-only]   |   node MR2c.mjs <cdpPort> --putback (only restore the label)
// Needs GitHub signed in on the Operations group page (record, test, rename) AND under My applications (runs).
// Record, build, test, approve, one checked scheduled run and one watched run; then this script renames the own label
// "QA-MD-good first issue" to "QA-MD-good-first-issue" on the QA test repository (its "Edit" menu item, never "Delete"),
// runs unwatched and watched, and renames it back.
// Read only: on issue #24 it presses the label in the side panel, which lists the issues with that label. The label and
// the issue exist already. Not the Labels page (its list did not load in two tests, MD-19), and not the issues list
// (its search box was recorded as typing, MD-01, and the run then needed a recovery step).
// NOT checked: the alert. A scheduled run that fails shows a Windows notification and writes nothing about it.
import { runMd, sleep, fail, assertNoAi, connect } from "./md.mjs";
import { nearCase, runScheduled } from "./helpers.mjs";

const REPO = "github.com/kndemo9970/QA-EZ-F4-W7-20261219114150-run3";
const ISSUE_PAGE = `${REPO}/issues/24`;
const OLD = "QA-MD-good first issue", NEW = "QA-MD-good-first-issue";
const ISSUE = "QA-MD-MR2c labelled issue";
let tool;
/** broken: the label has the new name. Otherwise the old one. Nothing is done if it already reads so. */
async function rename(broken) {
  const [from, to] = broken ? [OLD, NEW] : [NEW, OLD];
  const tab = await tool.siteTab("Github", /github\.com/);
  try {
    const page = tab.page;
    const item = (label) => page.locator("li").filter({ has: page.getByText(label, { exact: true }) });
    const open = async () => {
      await page.goto(`https://${REPO}/labels?q=QA-MD`);
      await item(OLD).or(item(NEW)).first().waitFor({ timeout: 60000 });
      await sleep(8000); // the menu button does nothing until GitHub has finished loading the page
    };
    await open();
    if (!(await item(to).count())) {
      const edit = page.getByRole("menuitem", { name: "Edit" });
      for (let n = 0; n < 3 && !(await edit.isVisible()); n++) {
        await item(from).locator("button[aria-haspopup]").last().click({ timeout: 15000 });
        await sleep(3000);
      }
      await edit.click({ timeout: 15000 });
      const box = page.getByRole("dialog").last();
      await box.getByLabel("Name").fill(to);
      await box.getByRole("button", { name: /^Save changes/ }).click();
      await sleep(5000);
      await open();
      if (!(await item(to).count())) fail(`the label was not renamed to "${to}"${broken ? "" : ": PUT IT BACK BY HAND"}`);
    }
    console.log(`  GitHub now shows the label "${to}"`);
  } finally {
    await tab.close();
  }
}

const spec = {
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
    tool = app;
    // The run proves itself by the workflow's agreed check (the issue's title); a read-only run leaves nothing to undo.
    const spec = {
      label: /good first issue/,
      now: /good-first-issue/,
      inputs: () => [],
      async check(kind) { console.log(`  ${kind}: finished, the labelled issue was on screen`); },
      async untouched(kind) { console.log(`  ${kind}: stopped; the workflow only reads, so there is nothing to check on the site`); },
      rename,
    };
    // The unwatched path, proven on the unchanged label before the rename, so a later stop is the rename's doing.
    const since = Date.now();
    const entry = await runScheduled(app, name, []);
    if (!entry.ok) fail(`the scheduled run did not finish: ${entry.message.slice(0, 300)}`);
    console.log("  scheduled run before the rename: finished");
    await sleep(2000);
    assertNoAi(name, since, 1);
    return nearCase(app, name, spec);
  },
};

if (process.argv.includes("--putback")) {
  const app = await connect(process.argv[2]);
  tool = app;
  try {
    await rename(false);
  } finally {
    await app.browser.close().catch(() => {});
  }
} else await runMd(spec);
