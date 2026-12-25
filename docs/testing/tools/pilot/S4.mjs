// Pilot S4 (E2, irreversible): send an intake form. Dev rehearsal only. Usage: node S4.mjs <cdpPort> [--runs-only]
// Uses the throwaway form of medium/MR1a (only its owner can answer it). The check counts the answers on the form's
// own Responses page; cleanup deletes every response.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCase, sleep, fail } from "../easy/lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const FORM_ID = "1vt5GNDld1L7hDpuXaOPgeCtqpC2mPW9Fcx07pO5tA68";
const FORM = "docs.google.com/forms/d/e/1FAIpQLSdI9C06eHNNW5whK1I6SVbtf9kJdsSV6TziE1E5BblFa1TgCw/viewform";
const THANKS = "Your response has been recorded";
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const values = (kind) => [[/name/i, `QA-PG-S4 ${kind} name ${stamp}`], [/city/i, `QA-PG-S4 ${kind} city ${stamp}`]];
const sent = [];
let tool;

async function responses(work) {
  const tab = await tool.siteTab("Google", /google\./);
  try {
    await tab.page.goto(`https://docs.google.com/forms/d/${FORM_ID}/edit#responses`);
    await sleep(10000);
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}

await runCase({
  id: "S4",
  title: "send intake form",
  prefix: "QA-PG",
  stateFile: path.join(here, "state.json"),
  choices: ["Yes, ask for approval first", /^Always this/i, /different (one )?(each|every) time/i, /^No, that only happened once/i, /^No, always/i, /^No, just/i, /^Stop\b/i],
  vary: [/name/i, /city/i],
  proof: THANKS,
  testInputs: () => values("test"),
  inputs: (n) => values(`run${n}`),
  async record(app) {
    await app.address(FORM);
    const page = app.recPage();
    const box = (title) => page.locator('div[role="listitem"]').filter({ hasText: title }).first().locator('input[type="text"]');
    await app.realClick(box("Your city")); // the wrong box first
    await app.realClick(box("Your name"));
    await app.type(`QA-PG-S4 rec nmae`);
    for (let i = 0; i < 4; i++) await app.key("{BACKSPACE}");
    await app.type(`name ${stamp}`);
    await app.realClick(box("Your city"));
    await app.type(`QA-PG-S4 rec city ${stamp}`);
    await app.realClick(page.locator('div[role="button"]').filter({ hasText: /^Submit$/ }));
    await page.getByText(THANKS).waitFor({ timeout: 30000 });
    console.log(`  recording card:\n${await app.text()}`);
  },
  async check(entry, added, typed, app) {
    tool = app;
    console.log(`  run message: ${entry.message.replace(/\s+/g, " ").slice(0, 300)}`);
    const body = await responses((p) => p.locator("body").innerText());
    console.log(`  form shows: ${body.match(/\d+\s+responses?/i)?.[0]}`);
    for (const [, v] of typed) {
      const n = body.split(v).length - 1;
      if (n !== 1) fail(`"${v}" is on the Responses page ${n} times, not once`);
    }
  },
  async cleanup(app) {
    tool = app;
    await responses(async (page) => {
      const body = await page.locator("body").innerText();
      const count = body.match(/(\d+)\s+responses?/i)?.[1] || "0";
      console.log(`  before cleanup the form holds ${count} responses; QA-PG values present: ${[...new Set(body.match(/QA-PG-S4 \w+ name/g))].join(", ")}`);
      if (count === "0") return;
      for (const target of [page.locator('[aria-label="More options for responses"]'), page.getByRole("menuitem", { name: /Delete all responses/ }), page.getByRole("button", { name: /^(OK|Delete)$/ }).last()]) {
        await target.click({ timeout: 15000 });
        await sleep(1500);
      }
      await sleep(5000);
      console.log(`  deleted ${count} responses from the throwaway form`);
    });
  },
});
