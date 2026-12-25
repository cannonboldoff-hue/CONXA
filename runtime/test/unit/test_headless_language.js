"use strict";
// PG-13: a scheduled list and the nightly check run without a window. Headless Chromium sends no list of languages (some
// sites then refuse it) and writes dates the way this computer does, not the way the recording showed them.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-headless-lang-"));
process.env.CONXA_DIR = path.join(home, ".conxa");
process.env.CONXA_DATA_DIR = path.join(home, "data");
delete process.env.CONXA_HOST_BROWSER_CDP;
fs.mkdirSync(path.join(process.env.CONXA_DIR, "skill-packs", "ws"), { recursive: true });
fs.writeFileSync(path.join(process.env.CONXA_DIR, "skill-packs", "ws", "pack.json"),
  JSON.stringify({ groups: [{ id: "g", name: "G", apps: [] }] }));

const { getCachedBrowser, releaseCachedBrowser } = require("../../app/browser");
const auth = { loadSession: async () => null, saveSession: async () => {} };

const browsers = new Set();

async function seenBySite(locale) {
  let languages;
  const server = require("node:http").createServer((req, res) => { languages = languages || req.headers["accept-language"]; res.end("ok"); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { browser, context, leaseKey } = await getCachedBrowser("ws", auth, { headless: true, groupId: "g", locale });
    browsers.add(browser);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const day = await page.evaluate(() => new Date(2026, 11, 3).toLocaleDateString());
    const language = await page.evaluate(() => navigator.language);
    releaseCachedBrowser(leaseKey);
    return { languages, day, language };
  } finally {
    server.close();
  }
}

test("a run without a window names the recording's languages and writes its dates", async (t) => {
  t.after(() => Promise.all([...browsers].map((b) => b.close())));
  assert.deepStrictEqual(await seenBySite("en-US"), { languages: "en-US,en;q=0.9", day: "12/3/2026", language: "en-US" });
  // Another workflow's language never comes from a browser kept open for the last one.
  assert.deepStrictEqual(await seenBySite("de-DE"), { languages: "de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7", day: "3.12.2026", language: "de" });
  // An older workflow, or a value that is no language, gets the language every recording was made in.
  for (const none of [undefined, "", "--no-sandbox"]) assert.strictEqual((await seenBySite(none)).languages, "en-US,en;q=0.9");
});
