// Changed 2026-12-20 after its last run: it now answers "No, just do it" (MD-18: a workflow that asks for a yes cannot
// be scheduled). Record it again (no flag) before the rename.
// Medium MR1a: Google Forms, the question "Your name" becomes "Your full name" (near match).
// Usage: node MR1a.mjs <cdpPort>
// Record, build, test, approve, one checked run; then this script renames the question in the throwaway form
// "QA-MD-MR1a throwaway form", runs unwatched (a schedule) and watched, and puts "Your name" back.
// The form answers only to its owner. Every response this script causes is deleted (the form is this case's own).
import { runMd, sleep, fail } from "./md.mjs";
import { nearCase } from "./helpers.mjs";

const FORM_ID = "1vt5GNDld1L7hDpuXaOPgeCtqpC2mPW9Fcx07pO5tA68";
const FORM = "docs.google.com/forms/d/e/1FAIpQLSdI9C06eHNNW5whK1I6SVbtf9kJdsSV6TziE1E5BblFa1TgCw/viewform";
const FORM_EDIT = `https://docs.google.com/forms/d/${FORM_ID}/edit`;
const THANKS = "Your response has been recorded";
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const values = (kind) => [[/name/i, `QA-MD-MR1a ${kind} name ${stamp}`], [/city/i, `QA-MD-MR1a ${kind} city ${stamp}`]];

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
// Renames the first question in the form's editor and reads it back after a reload.
async function rename(broken) {
  const [from, to] = broken ? ["Your name", "Your full name"] : ["Your full name", "Your name"];
  const tab = await tool.siteTab("Google", /google\./);
  try {
    const { page } = tab;
    const shows = async (title) => {
      await page.goto(FORM_EDIT);
      await sleep(8000);
      return page.getByText(title, { exact: true }).locator("visible=true").count();
    };
    if (await shows(to)) return console.log(`  the question already reads "${to}"`);
    const title = page.locator('div[role="textbox"]').filter({ hasText: new RegExp(`^${from}$`) }).locator("visible=true").first();
    await title.click();
    await sleep(2000);
    await page.locator('div[role="textbox"]').filter({ hasText: new RegExp(`^${from}$`) }).locator("visible=true").first().fill(to);
    await page.keyboard.press("Tab");
    await sleep(6000);
    if (!(await shows(to))) fail(`the question was not renamed to "${to}"`);
    console.log(`  the form's question now reads "${to}"`);
  } finally {
    await tab.close();
  }
}
const said = () => responses((page) => page.locator("body").innerText());

await runMd({
  id: "MR1a",
  title: "name question renamed",
  approvedName: "QA-MD-MR1a name question renamed",
  choices: ["No, just do it", /^Always this/i, "Different every time", /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [/name/i, /city/i],
  proof: THANKS,
  recovery: true, // a near match is a recovery without AI
  testInputs: () => values("test"),
  async record(app) {
    await app.address(FORM);
    const page = app.recPage();
    const box = (title) => page.locator('div[role="listitem"]').filter({ hasText: title }).first().locator('input[type="text"]');
    await app.realClick(box("Your name"));
    await app.type(`QA-MD-MR1a rec name ${stamp}`);
    await app.realClick(box("Your city"));
    await app.type(`QA-MD-MR1a rec city ${stamp}`);
    await app.markVaries(`rec name ${stamp}`);
    await app.realClick(page.locator('div[role="button"]').filter({ hasText: /^Submit$/ }));
    await app.markVaries(`rec city ${stamp}`);
    await page.getByText(THANKS).waitFor({ timeout: 30000 });
  },
  async listRun(app, name) {
    tool = app;
    return nearCase(app, name, {
      label: /Your name/,
      now: /Your full name/,
      inputs: values,
      async check(kind, typed) {
        const body = await said();
        for (const [, value] of typed) if (!body.includes(value)) fail(`${kind}: the form has no response holding "${value}"`);
        console.log(`  ${kind}: the response is in the form`);
      },
      async untouched(kind, typed) {
        const body = await said();
        if (typed.some(([, value]) => body.includes(value))) fail(`${kind}: a response was sent although the run did not finish`);
      },
      rename,
    });
  },
  async cleanup(app) {
    tool = app;
    await responses(async (page) => {
      const count = (await page.locator("body").innerText()).match(/(\d+)\s+responses?/i)?.[1] || "0";
      if (count === "0") return;
      for (const [what, target] of [
        ["menu", page.locator('[aria-label="More options for responses"]')],
        ["delete all", page.getByRole("menuitem", { name: /Delete all responses/ })],
        ["OK", page.getByRole("button", { name: /^(OK|Delete)$/ }).last()],
      ]) {
        await target.click({ timeout: 15000 }).catch((e) => { console.log(`  ${what}: ${e.message.slice(0, 700)}`); throw e; });
        await sleep(1500);
      }
      await sleep(5000);
      console.log(`  deleted ${count} responses from the throwaway form`);
    });
  },
});
