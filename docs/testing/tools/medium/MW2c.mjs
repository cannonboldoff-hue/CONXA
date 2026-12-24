// Medium MW2c: Gmail, find the message from one sender in a long inbox and download its attachment.
// Usage: node MW2c.mjs <cdpPort> [--runs-only]   |   --seed-only (send the test messages)   |   --cleanup (delete them)
// Needs both accounts signed in to the app's Google (Operations group page, and My applications for the runs):
// mail/u/0 = kirannandi01234 (the inbox searched), mail/u/1 = kirannandi010 (the sender). Owner, 2026-12-23.
// Mail goes only from the sender to that inbox. Every subject starts QA-MD-MW2c; one message has the attachment.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runMd, sleep, fail, sha256, connect } from "./md.mjs";

const TO = "kirannandi01234@gmail.com", FROM = "kirannandi010@gmail.com";
const TOTAL = 100, WITH_FILE = 5; // the 5th sent ends up on page 2 of the inbox
const FILE = "QA-MD-MW2c-report.txt";
const BODY = "QA-MD-MW2c test attachment. Nothing real is in this file.\n";
const SEARCH = `from:${FROM} has:attachment subject:QA-MD-MW2c`;
const mail = (u, q) => `https://mail.google.com/mail/u/${u}/#search/${encodeURIComponent(q)}`;

async function withGmail(app, work) {
  const tab = await app.siteTab("Google", /google\.com/);
  try {
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}

/** Opens an address in the account `u` and makes sure that really is that account. */
async function gmail(page, url, address) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.locator("input[name=q]").waitFor({ timeout: 60000 });
  await sleep(5000);
  if (!(await page.title()).includes(address)) fail(`this Gmail tab is not ${address}`);
}

/** How many conversations the search shows (Gmail's "1–50 of 100" counter, else the rows on screen). */
async function count(page, u, q, address) {
  await gmail(page, mail(u, q), address);
  const rows = await page.locator("tr.zA:visible").count();
  const total = await page.locator(".Dj:visible").first().innerText().then((t) => Number(t.match(/of\s+([\d,]+)/)?.[1].replace(/,/g, "")), () => 0);
  return total || rows;
}

async function seed(app) {
  await withGmail(app, async (page) => {
    const have = await count(page, 0, `from:${FROM} subject:QA-MD-MW2c`, TO);
    if (have >= TOTAL) return console.log(`  ${have} test messages are already in the inbox`);
    if (have) fail(`${have} test messages are in the inbox, not ${TOTAL}: run --cleanup first`);
    const file = path.join(os.tmpdir(), FILE);
    fs.writeFileSync(file, BODY);
    const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
    for (let n = 1; n <= TOTAL; n++) {
      const subject = `QA-MD-MW2c ${stamp} ${String(n).padStart(3, "0")}`;
      await page.goto(`https://mail.google.com/mail/u/1/?view=cm&fs=1&tf=1&to=${encodeURIComponent(TO)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent("QA-MD test message, delete after the test.")}`, { waitUntil: "domcontentloaded", timeout: 90000 });
      const send = page.locator('[role=button][aria-label^="Send "]').first();
      await send.waitFor({ timeout: 45000 });
      if (!(await page.title()).includes(FROM)) fail("the compose window is not the sender account");
      if (n === WITH_FILE) {
        await page.locator("input[type=file][name=Filedata]").setInputFiles(file);
        await page.getByText(FILE).first().waitFor({ timeout: 45000 });
        await sleep(5000);
      }
      // A click on "Send" does nothing in this view (seen 2026-12-24): the keyboard shortcut does. Gmail then closes
      // the window, which would take the tab with it.
      await page.evaluate(() => { window.close = () => {}; });
      await page.locator('div[aria-label="Message Body"]').first().click();
      await page.keyboard.press("Control+Enter");
      await page.getByText("Message sent").first().waitFor({ timeout: 45000 });
      if (n % 10 === 0) console.log(`  sent ${n} of ${TOTAL}`);
    }
    fs.rmSync(file);
    await sleep(20000);
    const got = await count(page, 0, `from:${FROM} subject:QA-MD-MW2c`, TO);
    console.log(`  the inbox shows ${got} test messages`);
  });
}

/** Moves every QA-MD-MW2c message to the bin: the received ones, then the sent copies. */
async function cleanup(app) {
  await withGmail(app, async (page) => {
    for (const [u, address, q] of [[0, TO, `from:${FROM} subject:QA-MD-MW2c`], [1, FROM, `to:${TO} subject:QA-MD-MW2c`]]) {
      let removed = 0;
      for (let round = 0; round < 6; round++) {
        await gmail(page, mail(u, q), address);
        const rows = page.locator("tr.zA:visible");
        const n = await rows.count();
        if (!n) break;
        const others = (await rows.allInnerTexts()).filter((t) => !t.includes("QA-MD-MW2c")).length;
        if (others) fail(`${others} rows in the search are not test messages: nothing deleted`);
        await page.locator('[role=checkbox]:visible').first().click();
        await page.locator('[role=button][aria-label="Delete"]:visible').first().click();
        removed += n;
        await sleep(5000);
      }
      console.log(`  ${address}: ${removed} test messages moved to the bin, ${await count(page, u, q, address)} left`);
    }
  });
}

if (process.argv.includes("--seed-only") || process.argv.includes("--cleanup")) {
  const app = await connect(process.argv[2]);
  try {
    await (process.argv.includes("--cleanup") ? cleanup : seed)(app);
  } finally {
    await app.browser.close().catch(() => {});
  }
} else await runMd({
  id: "MW2c",
  title: "gmail attachment by sender",
  approvedName: "QA-MD-MW2c gmail attachment by sender",
  choices: ["No, just do it", /^Always this/i, /same (one|thing|file|message) every time/i, /^Yes\b/i, /^No, that only happened once/i, /^No, always/i, /^Stop and show an error/i, /^Stop\b/i],
  vary: [],
  proof: FILE,
  untick: true,
  async record(app) {
    await app.address("mail.google.com/mail/u/0/#inbox");
    const page = app.recPage();
    if (!(await page.title()).includes(TO)) fail(`the recording browser is not on ${TO}`);
    await app.realClick(page.locator("input[name=q]"));
    await app.type(SEARCH);
    await app.key("{ENTER}");
    await page.waitForURL(/#search/, { timeout: 30000 });
    await sleep(4000);
    await app.realClick(page.locator("tr.zA:visible").filter({ hasText: "QA-MD-MW2c" }).first());
    const chip = page.locator(`span.aZo:visible, div.aQH span[download_url]:visible`).first();
    await chip.waitFor({ timeout: 30000 });
    await app.realClick(page.locator('[aria-label^="Download"]:visible, [data-tooltip="Download"]:visible').first(), chip);
    await sleep(8000);
  },
  async check(entry, added) {
    if (added.length !== 1) fail(`${added.length} files were downloaded`);
    if (sha256(fs.readFileSync(added[0])) !== sha256(Buffer.from(BODY))) fail(`${path.basename(added[0])} is not the attachment that was sent`);
    console.log(`  downloaded ${path.basename(added[0])}: the same bytes as sent`);
  },
});
