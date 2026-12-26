// Pilot S3 (M2): latest mail from a sender, download its attachment (Gmail). Dev rehearsal only.
// Usage: node S3.mjs <cdpPort> --send=A|B|C   (A, B: from the sender account; C: the inbox account to itself)
//        node S3.mjs <cdpPort> [--runs-only]
// mail/u/0 = the inbox searched, mail/u/1 = the sender (../medium/README.md). Mail goes only to the inbox account.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCase, connect, sleep, fail, sha256 } from "../easy/lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const TO = "kirannandi01234@gmail.com", FROM = "kirannandi010@gmail.com";
const body = (k) => `QA-PG-S3 attachment ${k}. Nothing real is in this file.\n`;
let runsChecked = 0;
const QUERY = (sender) => `from:${sender} has:attachment`;

async function send(app, key) {
  const tab = await app.siteTab("Google", /google\.com/);
  try {
    const page = tab.page, u = key === "C" ? 0 : 1, sender = u ? FROM : TO;
    const name = `QA-PG-S3-${key}.txt`, file = path.join(os.tmpdir(), name);
    fs.writeFileSync(file, body(key));
    await page.goto(`https://mail.google.com/mail/u/${u}/?view=cm&fs=1&tf=1&to=${encodeURIComponent(TO)}&su=${encodeURIComponent(`QA-PG-S3 ${key}`)}&body=${encodeURIComponent("QA-PG test message.")}`, { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator('[role=button][aria-label^="Send "]').first().waitFor({ timeout: 45000 });
    if (!(await page.title()).includes(sender)) fail(`the compose window is not ${sender}`);
    await page.locator("input[type=file][name=Filedata]").setInputFiles(file);
    await page.getByText(name).first().waitFor({ timeout: 45000 });
    await sleep(5000);
    await page.evaluate(() => { window.close = () => {}; });
    await page.locator('div[aria-label="Message Body"]').first().click();
    await page.keyboard.press("Control+Enter");
    await page.getByText("Message sent").first().waitFor({ timeout: 45000 });
    fs.rmSync(file);
    await sleep(15000);
    console.log(`  sent ${name} from ${sender} to ${TO}`);
  } finally {
    await tab.close();
  }
}

const key = process.argv.find((a) => a.startsWith("--send="))?.slice(7);
if (key) {
  const app = await connect(process.argv[2]);
  try { await send(app, key); } finally { await app.browser.close().catch(() => {}); }
} else await runCase({
  id: "S3",
  title: "latest mail attachment",
  prefix: "QA-PG",
  stateFile: path.join(here, "state.json"),
  runs: 3,
  // S3_KEEP=1: note a failed run and go on to the next input (find every fault first).
  expectStop: () => !!process.env.S3_KEEP,
  choices: [/Always the first row/i, /newest|latest|most recent/i, /Whichever .* matches/i, /different (one|message|mail|file|attachment)?\s*(each|every) time/i, /^No, just/i, /^Always/i, /same (place|one|thing) every time/i, /^No, always/i, /^No, that only happened once/i, /^Stop\b/i],
  vary: [/sender|from:|@|search|email|mail/i],
  proof: "QA-PG-S3",
  async record(app) {
    await app.address("mail.google.com/mail/u/0/#inbox");
    const page = app.recPage();
    if (!(await page.title()).includes(TO)) fail(`the recording browser is not on ${TO}`);
    await app.realClick(page.getByRole("link", { name: /^Starred/ }).first()); // the wrong click, then back (Starred prefills the search box)
    await app.realClick(page.getByRole("link", { name: /^Inbox/ }).first());
    // Gmail can lay its "Loading" bar over the search box after a view change: a person waits for it to go.
    await page.waitForFunction(() => { const r = document.querySelector("input[name=q]").getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.name === "q"; }, null, { timeout: 60000 })
      .catch(async () => console.log(`  search box still covered by: ${await page.evaluate(() => { const r = document.querySelector("input[name=q]").getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.outerHTML.slice(0, 400); })}`));
    await app.realClick(page.locator("input[name=q]"));
    await app.type(`${QUERY(FROM)}x`); // the typo, then corrected
    await app.key("{BACKSPACE}");
    await app.key("{ENTER}");
    await page.waitForURL(/#search\/from/, { timeout: 30000, waitUntil: "commit" }).catch(async (e) => {
      const shot = path.join(os.tmpdir(), "qa-pg-s3-nosearch.png");
      await page.screenshot({ path: shot }).catch(() => {});
      await app.studio.screenshot({ path: shot.replace(".png", "-app.png") }).catch(() => {});
      console.log(`  no search at ${page.url()} box=${JSON.stringify(await page.locator("input[name=q]").inputValue())} (${shot})\n${await app.text()}`);
      throw e;
    });
    await sleep(4000);
    await page.locator("tr.zA:visible").first().waitFor({ timeout: 30000 }).catch(async (e) => {
      const shot = path.join(os.tmpdir(), "qa-pg-s3-norows.png");
      await page.screenshot({ path: shot }).catch(() => {});
      console.log(`  no rows at ${page.url()} (${shot})`);
      throw e;
    });
    await app.realClick(page.locator("tr.zA:visible").first());
    const chip = page.locator(`span.aZo:visible, div.aQH span[download_url]:visible`).first();
    await chip.waitFor({ timeout: 30000 });
    await app.realClick(page.locator('[aria-label^="Download"]:visible, [data-tooltip="Download"]:visible').first(), chip);
    await sleep(8000);
    console.log(`  recording card:\n${await app.text()}`);
  },
  inputs: (n) => {
    const sender = n === 3 ? TO : FROM;
    return [[/sender|from|search|email/i, process.env.S3_QUERY ? QUERY(sender) : sender]];
  },
  async beforeRun(app, n) { if (n === 2) await send(app, "B"); },
  async check(entry, added, values) {
    const fail = (m) => { if (!process.env.S3_KEEP) throw new Error(m); console.log(`  RUN WRONG/FAILED: ${m}`); };
    const want = values[0][1].includes(TO) ? "C" : runsChecked++ ? "B" : "A";
    console.log(`  run message: ${entry.message}`);
    if (added.length !== 1) fail(`the run saved ${added.length} files (${added.join(", ")}), not 1`);
    if (!added.length) return;
    const got = fs.readFileSync(added[0]);
    console.log(`  saved ${path.basename(added[0])}: ${JSON.stringify(got.toString().slice(0, 80))} sha256 ${sha256(got)}`);
    if (got.toString() !== body(want)) fail(`expected attachment ${want}`);
  },
});
