// not replayed yet
// Medium MR3b: Salesforce, the session ends after a short idle time.
// Usage: node MR3b.mjs <cdpPort> [--runs-only] [--changed]
// Needs Salesforce signed in on the Operations group page (record, test) AND under My applications (runs).
// Without --changed: record, build, test, approve, one run (reads only: opens one test account), then BLOCKED.
// The break is the OWNER's own admin edit, never made here: Setup > Session Settings > "Timeout value" set to the
// shortest, Save; sign in again under My applications; leave Conxa idle longer than that; run with --changed. Put the
// old value back afterwards. With --changed the run must stop fast on the sign-in page and type nothing.
// The --changed run leaves Salesforce marked signed out for later runs: sign in again afterwards.
import { runMd, fail, Blocked, assertNoAi, sleep } from "./md.mjs";
import { runLost, lostWrong } from "./helpers.mjs";

const ORG = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com";
const ACCOUNT = "QA13 Beta";
const changed = process.argv.includes("--changed");
if (changed && !process.argv.includes("--runs-only")) process.argv.push("--runs-only");

await runMd({
  id: "MR3b",
  title: "Salesforce idle sign-out",
  approvedName: "QA-MD-MR3b Salesforce idle sign-out",
  choices: ["No, just do it", /^Always this/i, /^Yes\b/i, /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  proof: "Account Owner", // only on the account's own page
  recovery: true,
  async record(app) {
    await app.address(`${ORG}/lightning/o/Account/list?filterName=AllAccounts`);
    const page = app.recPage();
    const link = page.locator("table tbody th a").filter({ hasText: new RegExp(`^${ACCOUNT}$`) }).first();
    await link.waitFor({ timeout: 60000 });
    await sleep(3000);
    await app.realClick(link);
    await page.getByText("Account Owner").first().waitFor({ timeout: 45000 });
  },
  async listRun(app, name) {
    if (!changed) {
      const since = Date.now();
      const entry = await app.runOnce(name);
      if (!entry.ok) fail(`the base run did not finish: ${entry.message.slice(0, 300)}`);
      assertNoAi(name, since, 1);
      throw new Blocked("base run passed; the owner has not set the shortest session timeout (WAITING-FOR-OWNER), then run with --changed");
    }
    const lost = await runLost(app, name, [], { shot: "MR3b-lost-session" });
    console.log(`  stopped after ${lost.seconds} s; typed on the sign-in page: ${lost.typed}`);
    const wrong = lostWrong(lost);
    if (wrong) fail(wrong);
    return 0;
  },
});
