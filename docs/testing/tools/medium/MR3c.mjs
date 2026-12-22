// not replayed yet: the sign-out break has never run.
// Medium MR3c: Google, signed out by another tab.
// Usage: node MR3c.mjs <cdpPort> [--runs-only] [--signout]
// Without --signout: record, build, test, approve, one run (reads only: opens this loop's throwaway form and its
// Responses tab; changes nothing), then BLOCKED.
// With --signout: RUN IT LAST. When the run asks for the form, another tab of the same browser opens Google's own
// sign-out. That ends the Google session on Google's side for every copy of it: the owner signs in again afterwards.
import { runMd, sleep, fail, Blocked, assertNoAi } from "./md.mjs";
import { runLost, lostWrong } from "./helpers.mjs";

const FORM_EDIT = "docs.google.com/forms/d/1vt5GNDld1L7hDpuXaOPgeCtqpC2mPW9Fcx07pO5tA68/edit"; // QA-MD-MR1a throwaway form
const signout = process.argv.includes("--signout");
if (signout && !process.argv.includes("--runs-only")) process.argv.push("--runs-only");

await runMd({
  id: "MR3c",
  title: "Google signed out by another tab",
  approvedName: "QA-MD-MR3c Google signed out by another tab",
  choices: ["No, just do it", /^Always this/i, /^Yes\b/i, /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  proof: "Accepting responses", // the switch on the Responses tab
  recovery: true,
  async record(app) {
    await app.address(FORM_EDIT);
    const page = app.recPage();
    const tab = page.getByRole("tab", { name: /^Responses/ });
    await tab.waitFor({ timeout: 45000 });
    await sleep(3000);
    await app.realClick(tab);
    await sleep(4000);
  },
  async listRun(app, name) {
    if (!signout) {
      const since = Date.now();
      const entry = await app.runOnce(name);
      if (!entry.ok) fail(`the base run did not finish: ${entry.message.slice(0, 300)}`);
      assertNoAi(name, since, 1);
      throw new Blocked("base run passed; the sign-out break is to be run last (--signout), after which the owner signs in to Google again");
    }
    const lost = await runLost(app, name, [], {
      at: /docs\.google\.com\/forms\/d\/[^/]+\/edit/,
      // The request is held while the other tab signs out; then it goes on, to a site that no longer knows the person.
      breaker: async (page) => {
        await page.evaluate(() => { window.open("https://accounts.google.com/Logout", "_blank"); });
        console.log("  BREAK: another tab of the run's browser opened Google's sign-out");
        await sleep(10000);
        return true;
      },
      shot: "MR3c-lost-session",
    });
    console.log(`  stopped after ${lost.seconds} s; typed on the sign-in page: ${lost.typed}`);
    console.log("  NOW: sign in to Google again (My applications and the Operations group page)");
    const wrong = lostWrong(lost);
    if (wrong) fail(wrong);
    return 0;
  },
});
