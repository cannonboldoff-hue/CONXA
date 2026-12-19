// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W4: send the owner's public "QA- Pilot intake" Google Form. Usage: node W4.mjs <cdpPort> [--runs-only] [--runs=N]
// Each recording, test and run sends ONE real response that cannot be deleted here: 5 per full default pass (3 runs).
// Limit: the Responses tab belongs to another account, so arrival is proven by the thank-you page only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCase, fail } from "./lib.mjs";

const FORM = "docs.google.com/forms/d/e/1FAIpQLSfk-Xaw981kFpz_xUvLZd3JGbuSf6nF2gBH0vCWlwN4FL_4AQ/viewform";
const LOG = path.join(os.homedir(), ".conxa-dev/accounts/dev-org/computer/.conxa/logs/recovery.log");
const THANKS = "Your response has been recorded";

await runCase({
  id: "W4",
  title: "send pilot form",
  approvedName: "QA-EZ-F4-W4 send pilot form",
  // The model words the question titles differently each build; the option labels stay the same.
  choices: ["Yes, ask for approval first", /^Always this.*form/i, "Different every time"],
  proof: THANKS,
  inputs: (n, stamp) => [
    [/company/i, `QA-EZ-F4 Co run${n} ${stamp}`],
    [/note/i, `QA-EZ-F4 note run${n} ${stamp}`],
    [/choice|size|team/i, n === 2 ? "Large" : "Small"],
  ],
  async record(app) {
    await app.address(FORM);
    const page = app.recPage();
    const question = (title) => page.locator('div[role="listitem"]').filter({ hasText: title }).first();
    await app.realClick(question("Company").locator('input[type="text"]'));
    await app.type("QA-EZ-F4 Co rec");
    await app.realClick(question("Team size").locator("label").filter({ hasText: "Small" }));
    await app.realClick(question("Notes").locator("textarea"));
    await app.type("QA-EZ-F4 note rec");
    await app.realClick(page.locator('div[role="button"]').filter({ hasText: /^Submit$/ }));
    await page.getByText(THANKS).waitFor({ timeout: 30000 });
  },
  async check(entry) {
    if (!/URL: https:\/\/docs\.google\.com\/forms\/\S*\/formResponse/.test(entry.message)) fail(`the run did not end on the thank-you page: ${entry.message.slice(0, 200)}`);
    const id = entry.message.match(/run_id: (\w+)/)?.[1] || fail("the run has no run id");
    const proofs = fs.readFileSync(LOG, "utf8").split("\n").filter((l) => l.includes(id)).map((l) => JSON.parse(l)).filter((e) => e.event === "proof");
    const unproven = proofs.filter((e) => e.verdict !== "proven");
    if (!proofs.length || unproven.length) fail(`run ${id}: ${proofs.length} proofs, not proven: ${JSON.stringify(unproven).slice(0, 200)}`);
  },
});
