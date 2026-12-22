// not replayed yet
// SUBSTITUTE for MR3 (lost session) on a local page (SYNTHETIC; not a pass of MR3a, MR3b or MR3c). Not in run-all.
// Usage: node MR3fx.mjs <cdpPort> [--runs-only]
// The "session" is one cookie that fixtures/session/app.html sets. One run goes through; the next has the cookie
// deleted from its own page before reports.html is requested, so the page sends it to login.html.
// Limit: localhost is not an app of the group, so this covers noticing the sign-in page, stopping fast and typing
// nothing. It does not cover the "your sign-in ran out" wait, nor the mark that keeps the app signed out afterwards.
import { runMd, fail, sleep } from "./md.mjs";
import { dropCookies, runLost, lostWrong } from "./helpers.mjs";

const BASE = "http://127.0.0.1:8099/session";
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const note = (kind) => [[/note/i, `QA-MD-MR3fx ${kind} note ${stamp}`]];

await runMd({
  id: "MR3fx",
  title: "local page signed out",
  approvedName: "QA-MD-MR3fx local page signed out",
  choices: ["No, just do it", /^Always this/i, "Different every time", /^Yes\b/i, /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/note/i],
  proof: "Note stored for this report",
  testInputs: () => note("test"),
  async record(app) {
    await app.address(`${BASE}/app.html`);
    const page = app.recPage();
    await app.realClick(page.getByRole("link", { name: "Open reports" }));
    await page.waitForURL(/reports\.html/);
    await sleep(2000);
    await app.realClick(page.locator("#note"));
    await app.type(`QA-MD-MR3fx rec note ${stamp}`);
    await app.realClick(page.locator("button[type=submit]"));
    await app.markVaries(`rec note ${stamp}`);
    await page.getByText("Note stored for this report").waitFor({ timeout: 15000 });
  },
  async listRun(app, name) {
    const base = await app.runOnce(name, note("base"));
    if (!base.ok) fail(`the run before the break did not finish: ${base.message.slice(0, 300)}`);
    console.log("  base run finished");
    const lost = await runLost(app, name, note("lost"), {
      at: /\/session\/reports\.html/,
      breaker: async (page) => (await dropCookies(page, /^127\.0\.0\.1$/)) > 0,
      shot: "MR3fx-lost-session",
    });
    console.log(`  stopped after ${lost.seconds} s; typed on the sign-in page: ${lost.typed}`);
    const wrong = lostWrong(lost);
    if (wrong) fail(wrong);
    return 2;
  },
});
