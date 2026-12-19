// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy R5 (recovery): a walkthrough prompt covers the Salesforce Accounts list. Usage: node R5.mjs <cdpPort>
// SYNTHETIC break: a full-page dialog put over the run page. Run 1 ('Next' + 'Got it') must be closed by the run itself;
// run 2 (consent wording + 'Got it') must be left alone and the run stop. Reuses the approved R3 workflow (run R3.mjs first).
// Changes nothing in Salesforce (it only opens the row's menu).
import fs from "node:fs";
import { runCase, runEvents, watchPages, dialogBreak, judgeDialog, TERMS, fail } from "./lib.mjs";

const LIST = /force\.com\/lightning\/o\/Account\/list/;
const WALK = ["Meet your Accounts list", "Use the list view to find your accounts quickly. Step 1 of 3.", ["Next", "Got it"]];
let dialog, stopMenu, menu, row, workflow, since, n;

await runCase({
  id: "R5",
  reuse: "R3",
  recovery: true,
  title: "walkthrough prompt after sign-in",
  approvedName: "QA-EZ-F4-R3 row action below the fold",
  runs: 2,
  expectStop: (i) => i === 2,
  async beforeRun(app, i) {
    n = i;
    await dialog?.stop();
    await stopMenu?.();
    workflow = JSON.parse(fs.readFileSync(new URL("./state.json", import.meta.url), "utf8")).R3;
    since = Date.now();
    menu = false;
    dialog = dialogBreak(app, LIST, (p) => p.getByPlaceholder("Search this list...").isVisible(), i === 1 ? WALK : TERMS);
    row = false;
    // As in R3: the row is read before its menu opens; its name sits in a shadow root that only Playwright's text search reads.
    stopMenu = watchPages(app, LIST, null, async (p) => {
      if (!row && (await p.getByRole("button", { name: /Show Actions/i }).count()) === 1 && (await p.locator("tr", { hasText: "QA- Pilot Co" }).count()) === 1) row = true;
      if (!menu && (await p.getByRole("menuitem", { name: "Change Owner" }).isVisible())) menu = true;
    });
  },
  async check(entry, _added, _values, app) {
    await dialog.stop();
    await stopMenu();
    await judgeDialog({ n, entry, app, target: /show actions/i, seen: dialog.seen, events: runEvents(workflow, since) });
    if (n === 1 && !row) fail("the list was not down to the one row, QA- Pilot Co");
    if (n === 1 && !menu) fail("the row menu with Change Owner did not open");
    if (n === 2 && menu) fail("the row menu opened behind a consent dialog");
  },
  async cleanup() { await dialog?.stop(); await stopMenu?.(); },
});
