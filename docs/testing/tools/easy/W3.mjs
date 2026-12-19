// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W3: download the daily euro reference rate file from the ECB. Usage: node W3.mjs <cdpPort> [--runs-only]
import { runCase, download, sha256, sleep, fail } from "./lib.mjs";
import fs from "node:fs";

await runCase({
  id: "W3",
  title: "ECB rate file",
  approvedName: "QA-EZ-F4-W3 ECB rate file",
  choices: [/^Always the .*CSV/i, "Only sometimes"],
  async record(app) {
    await app.address("www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html");
    const page = app.recPage();
    const cookie = page.getByText("I understand and I accept the use of cookies").first();
    if (await cookie.isVisible().catch(() => false)) await app.realClick(cookie);
    else console.log("W3 note: no cookie notice this time, so the 'only sometimes' question is not exercised");
    const link = page.locator('a[href*="eurofxref.zip"]').first();
    await link.scrollIntoViewIfNeeded();
    await sleep(2000);
    await app.realClick(link);
    await app.waitText(/Downloaded a file/, 30000);
  },
  async check(_entry, added) {
    const direct = await download("https://www.ecb.europa.eu/stats/eurofxref/eurofxref.zip");
    const zip = added.find((f) => f.endsWith(".zip")) || fail("the run saved no zip");
    if (sha256(fs.readFileSync(zip)) !== sha256(direct.body)) fail("the saved zip differs from the ECB's current file");
  },
});
