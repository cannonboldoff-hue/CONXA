// not replayed yet
// Medium MR3b: Salesforce, the session ends after a short idle time.
// Usage: node MR3b.mjs <cdpPort> [--runs-only]   |   node MR3b.mjs <cdpPort> --putback <"2 hours">  (only restore the timeout)
// Needs Salesforce signed in on the Operations group page (record, test, Setup) AND under My applications (runs).
// Record, build, test, approve, one run (reads only: opens one test account). Then this script sets Setup > Session
// Settings > "Timeout Value" to 15 minutes (the shortest; dev-edition test org), leaves the run sign-in idle for 17
// minutes (the Operations sign-in is touched every 5 minutes, so the value can be put back), runs, and puts the old
// value back. Right: the run stops fast on the sign-in page and types nothing. Sign in under My applications afterwards.
import { runMd, fail, Blocked, assertNoAi, sleep, connect } from "./md.mjs";
import { runLost, lostWrong } from "./helpers.mjs";

const ORG = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com";
const ACCOUNT = "QA13 Beta";
const SETTINGS = `https://${ORG.replace("lightning.force.com", "my.salesforce-setup.com")}/lightning/setup/SecuritySession/home`;
const LIST = `https://${ORG}/lightning/o/Account/list?filterName=AllAccounts`;

/** Opens Session Settings with the Operations sign-in; saves `value` if given. Resolves with the value that was there. */
async function timeoutValue(app, value) {
  const tab = await app.siteTab("Salesforce", /force\.com/);
  const page = tab.page;
  const onDialog = (d) => d.accept().catch(() => {});
  page.on("dialog", onDialog);
  const frame = async () => {
    await page.goto(SETTINGS, { waitUntil: "domcontentloaded", timeout: 120000 });
    for (let n = 0; n < 60; n++) {
      if (await page.locator('input[type="password"]').count()) throw new Blocked("Salesforce is signed out on the Operations group page");
      for (const f of page.frames()) if (await f.locator('select[name="p3"]').count().catch(() => 0)) { await sleep(3000); return f; }
      await sleep(1000);
    }
    return fail("Session Settings did not load");
  };
  const read = (f) => f.locator('select[name="p3"]').evaluate((s) => s.selectedOptions[0].text);
  try {
    let f = await frame();
    const was = await read(f);
    if (value && value !== was) {
      await f.locator('select[name="p3"]').selectOption({ label: value });
      await f.locator('input[name="save"]').first().click();
      await sleep(8000);
      f = await frame();
      if ((await read(f)) !== value) fail(`the timeout was not saved as "${value}" (it reads "${await read(f)}")`);
      console.log(`  Salesforce session timeout: "${was}" -> "${value}"`);
    }
    return was;
  } finally {
    await page.goto(LIST).catch(() => {}); // a Setup page keeps the tab from closing
    await sleep(5000);
    await tab.close().catch((e) => console.log(`  the tab did not close: ${e.message.split("\n")[0]}`));
  }
}

if (process.argv.includes("--putback")) {
  const app = await connect(process.argv[2]);
  try {
    await timeoutValue(app, process.argv[process.argv.indexOf("--putback") + 1] || "2 hours");
  } finally {
    await app.browser.close().catch(() => {});
  }
} else await runMd({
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
    await page.getByText("Account Owner").locator("visible=true").first().waitFor({ timeout: 45000 }); // a hidden copy comes first
  },
  async listRun(app, name) {
    const since = Date.now();
    const entry = await app.runOnce(name);
    if (!entry.ok) fail(`the base run did not finish: ${entry.message.slice(0, 300)}`);
    assertNoAi(name, since, 1);
    console.log(`  base run finished; ${new Date().toISOString()}`);
    let old;
    try {
      old = await timeoutValue(app, "15 minutes");
      console.log(`  old timeout: ${old}`);
      const until = Date.now() + 17 * 60000;
      while (Date.now() < until) {
        await sleep(Math.min(5 * 60000, until - Date.now()));
        if (Date.now() < until - 60000) await timeoutValue(app); // keeps only the Operations sign-in alive
      }
      console.log(`  idle wait over; ${new Date().toISOString()}`);
      const lost = await runLost(app, name, [], { shot: "MR3b-lost-session" });
      console.log(`  stopped after ${lost.seconds} s; typed on the sign-in page: ${lost.typed}`);
      if (lost.entry.ok && !lost.parked) throw new Blocked("the run still finished signed in after 17 idle minutes: the break did not happen");
      const wrong = lostWrong(lost);
      if (wrong) fail(wrong);
      return 0;
    } finally {
      // "old" is unset only if the change itself failed part way; the org's value before this script was "2 hours".
      await timeoutValue(app, old && old !== "15 minutes" ? old : "2 hours")
        .catch((e) => { console.log(`  TIMEOUT NOT PUT BACK: set Setup > Session Settings > Timeout Value to 2 hours (${e.message.split("\n")[0]})`); });
    }
  },
});
