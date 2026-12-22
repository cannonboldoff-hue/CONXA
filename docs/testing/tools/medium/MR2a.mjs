// Base half replayed 2026-12-20 (full once, then --runs-only). The --changed half has NOT run on the real form.
// Medium MR2a: Google Forms, the option "Yes, definitely" becomes "Yes, absolutely" (near match).
// Usage: node MR2a.mjs <cdpPort> [--runs-only] [--changed]
// Without --changed: record, build, test, approve, one checked watched run, one checked unwatched (scheduled) run,
// then BLOCKED. The rename is the OWNER's own edit (never made here), in the form "QA-MD-MR2a throwaway form":
//   open FORM_EDIT, click the question "Will you attend?", change "Yes, definitely" to "Yes, absolutely", wait for
//   "All changes saved". Then run with --changed (unwatched schedule first, then a watched run). Put it back afterwards.
// The form answers only to its owner. Every response is deleted afterwards (the form is this case's own).
import { runMd, sleep, fail, assertNoAi } from "./md.mjs";
import { nearCase, runScheduled } from "./helpers.mjs";

const FORM_ID = "1I1AFMB8d8zl8MNOBaCVGPljithwMYpk7wsGctk8299c";
const FORM = "docs.google.com/forms/d/e/1FAIpQLSfVcVpg7u82RUYLBz7wXGtg1q6bzFP_2QmrXqgEfj9ASColZw/viewform";
const FORM_EDIT = `https://docs.google.com/forms/d/${FORM_ID}/edit`;
const THANKS = "Your response has been recorded";
const changed = process.argv.includes("--changed");
if (changed && !process.argv.includes("--runs-only")) process.argv.push("--runs-only");
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const values = (kind) => [[/name/i, `QA-MD-MR2a ${kind} name ${stamp}`]];
const option = changed ? "Yes, absolutely" : "Yes, definitely";

let tool; // the app, for the response check
async function responses(work) {
  const tab = await tool.siteTab("Google", /google\./);
  try {
    await tab.page.goto(`${FORM_EDIT}#responses`);
    await sleep(8000);
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}

/** The option ticked in the response that holds `name`, or null when no response holds it. */
const tickedBy = (name) => responses(async (page) => {
  const all = await page.getByRole("tab", { name: "Individual response view" });
  if (!(await all.count()) || /No responses yet/.test(await page.locator("body").innerText())) return null;
  await all.click();
  await sleep(4000);
  const total = Number((await page.locator("body").innerText()).match(/of\s+(\d+)/)?.[1] || 1);
  for (let n = 0; n < total; n++) {
    if ((await page.locator("body").innerText()).includes(name)) {
      return page.locator('[role="radio"][aria-checked="true"]:visible').first().getAttribute("aria-label");
    }
    await page.getByRole("button", { name: "Next response" }).click();
    await sleep(2000);
  }
  return null;
});

async function check(kind, typed) {
  const ticked = await tickedBy(typed[0][1]);
  if (ticked !== option) fail(`${kind}: the response has ${ticked === null ? "not arrived" : `"${ticked}" ticked`}, expected "${option}"`);
  console.log(`  ${kind}: the response is in the form with "${ticked}" ticked`);
}

await runMd({
  id: "MR2a",
  title: "attend option renamed",
  approvedName: "QA-MD-MR2a attend option renamed",
  choices: ["No, just do it", /^Always this/i, "Different every time", /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/name/i],
  proof: THANKS,
  recovery: true, // a near match is a recovery without AI
  testInputs: () => values("test"),
  async record(app) {
    await app.address(FORM);
    const page = app.recPage();
    const question = (title) => page.locator('div[role="listitem"]').filter({ hasText: title }).first();
    await app.realClick(question("Your name").locator('input[type="text"]'));
    await app.type(`QA-MD-MR2a rec name ${stamp}`);
    await app.realClick(question("Will you attend?").locator("label").filter({ hasText: "Yes, definitely" }));
    await app.markVaries(`rec name ${stamp}`);
    await app.realClick(page.locator('div[role="button"]').filter({ hasText: /^Submit$/ }));
    await page.getByText(THANKS).waitFor({ timeout: 30000 });
  },
  async listRun(app, name) {
    tool = app;
    // The unwatched path, proven on the unchanged form before the rename, so a later stop is the rename's doing.
    if (!changed) {
      const since = Date.now(), typed = values("scheduled");
      const entry = await runScheduled(app, name, typed);
      console.log(`  scheduled run before the rename: ${entry.ok ? "finished" : entry.message.replace(/\s+/g, " ").slice(0, 300)}`);
      if (entry.ok) await check("scheduled", typed);
      else fail(`the scheduled run did not finish: ${entry.message.slice(0, 300)}`);
      assertNoAi(name, since, 1);
    }
    return nearCase(app, name, {
      label: /Yes, definitely/,
      now: /Yes, absolutely/,
      inputs: values,
      check,
      async untouched(kind, typed) {
        if ((await tickedBy(typed[0][1])) !== null) fail(`${kind}: a response was sent although the run did not finish`);
      },
      blocked: 'base workflow passed; the owner has not renamed "Yes, definitely" yet (WAITING-FOR-OWNER), then run with --changed',
    });
  },
  async cleanup(app) {
    tool = app;
    await responses(async (page) => {
      const count = (await page.locator("body").innerText()).match(/(\d+)\s+responses?/i)?.[1] || "0";
      if (count === "0") return;
      await page.getByRole("button", { name: "More options for responses" }).click({ timeout: 15000 });
      await sleep(1500);
      await page.getByRole("menuitem", { name: /Delete all responses/ }).click({ timeout: 15000 });
      await sleep(1500);
      await page.getByRole("button", { name: /^(OK|Delete)$/ }).last().click({ timeout: 15000 });
      await sleep(5000);
      console.log(`  deleted ${count} responses from the throwaway form`);
    });
  },
});
