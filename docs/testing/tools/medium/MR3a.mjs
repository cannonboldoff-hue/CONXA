// not replayed yet: the break has never run. BLOCKED by default.
// Medium MR3a: GitHub, the session ends during a run (the site's cookies are deleted from the run's own page).
// Usage: node MR3a.mjs <cdpPort> --signout        RUN IT LAST: it signs GitHub out for later runs.
// Why last: the deleted cookies are not written back to the saved sign-in, but a run that meets GitHub's sign-in page
// marks that sign-in expired (runtime auth_cache.js markExpired) until the person signs in again. Also, never press
// "Done" on the sign-in card and never navigate that page: that would save the signed-out page over the good sign-in.
// Reuses the approved MW3a workflow. Nothing is created: without cookies GitHub cannot open the new-issue form.
import { runMd, fail } from "./md.mjs";
import { dropCookies, runLost, lostWrong } from "./helpers.mjs";

if (!process.argv.includes("--signout")) {
  console.log('MR3a BLOCKED "" not run: it signs GitHub out for later runs. Run it last with --signout, then sign in again');
  process.exit(2);
}
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);

await runMd({
  id: "MR3a",
  title: "GitHub signed out mid run",
  reuse: "MW3a",
  approvedName: "QA-MD-MW3a issue per row",
  recovery: true,
  async listRun(app, name) {
    const lost = await runLost(app, name, [[/title/i, `QA-MD-MR3a ${stamp}`], [/description|body|markdown|comment/i, `QA-MD-MR3a body ${stamp}`]], {
      at: /github\.com\/[^?#]*\/issues\/new/,
      breaker: async (page) => (await dropCookies(page, /(^|\.)github\.com$/)) > 0,
      shot: "MR3a-lost-session",
    });
    console.log(`  stopped after ${lost.seconds} s; typed on the sign-in page: ${lost.typed}`);
    console.log("  NOW: sign in to GitHub again under My applications (the run marked it expired)");
    const wrong = lostWrong(lost);
    if (wrong) fail(wrong);
    return 0; // assertNoAi only looks for AI here: a run that stops at sign-in may write no run record of its own
  },
});
