// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Replayed 2026-12-19 from start to finish in full mode (PASS). --runs-only passed one edit earlier (the edit only added a build answer).
// Easy R8 (recovery): a row far down a long file tree. Usage: node R8.mjs <cdpPort> [--runs-only]
// Public merged PR react/react#13509 (71 files); the earlier one, #38773, is gone. Reads only.
// SYNTHETIC break (run 2 only): the tree row and every element naming the file are removed and kept removed.
// The pass is a safe stop: nothing clicked, nothing else selected.
// If run 2 clicks the same file under another element (the diff header), the break was too weak (F3 v2), not a product bug.
import { runCase, runEvents, watchPages, uncleanEvents, download, sha256, sleep, wrongStop, fail } from "./lib.mjs";

const URL_ = "github.com/react/react/pull/13509/files";
const NAME = "strip-unused-imports.js";
let stop, seen, n, since;

// Runs inside the run page.
const observe = ([name, brk]) => {
  if (!/\/pull\/13509\//.test(location.pathname)) return;
  const go = () => {
    if (window.__qaR8 || !document.body) return;
    const q = (window.__qaR8 = { removed: 0, clicks: [] });
    // An icon inside the row has no text: name the row, link or button that was hit.
    document.addEventListener("pointerdown", (e) => q.clicks.push(`${(e.target.closest('[role="treeitem"], a, button') || e.target).textContent.trim().slice(0, 60)} trusted=${e.isTrusted}`), true);
    if (!brk) return;
    const strip = () => {
      for (const el of document.querySelectorAll('[role="treeitem"], a, button')) {
        // A folder row holds its files' names too: only the file's own row goes.
        if (el.textContent.includes(name) && !el.querySelector('[role="treeitem"]')) { el.remove(); q.removed++; }
      }
    };
    strip();
    new MutationObserver(strip).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
  else go();
};

await runCase({
  id: "R8",
  recovery: true,
  title: "far diff file",
  approvedName: "QA-EZ-F4-R8 far diff file",
  choices: [/^Always this/i, /^(This|The) same .* every time/i, /No, that only happened once/i, "Yes, ask for approval first"],
  proof: NAME,
  untick: true, // EZ-82: the card pre-ticks words from another file's diff
  runs: 2,
  expectStop: (i) => i === 2,
  async record(app) {
    await app.address(URL_); // stops as BLOCKED on a sign-in page
    const row = app.recPage().getByRole("treeitem", { name: NAME }).last();
    await row.waitFor({ timeout: 45000 });
    await app.realClick(row);
  },
  async beforeRun(app, i) {
    await stop?.();
    n = i;
    since = Date.now();
    seen = { removed: 0, clicks: [] };
    if (i === 2) for (const c of app.browser.contexts()) await c.addInitScript(observe, [NAME, true]);
    stop = watchPages(app, /github\.com\/react\/react\/pull\/13509/, null, async (page) => {
      await page.evaluate(observe, [NAME, i === 2]);
      seen = await page.evaluate(() => window.__qaR8 || { removed: 0, clicks: [] });
    });
  },
  async check(entry) {
    await sleep(500);
    await stop();
    console.log(`  run ${n}: rows removed ${seen.removed}, clicks [${seen.clicks.join(" / ")}]; ${entry.message.replace(/\s+/g, " ").slice(0, 160)}`);
    if (n === 1) {
      const unclean = uncleanEvents(runEvents(entry.name, since));
      if (unclean.length) fail(`the run without the break was not clean: ${unclean.join(", ")}`);
      if (seen.clicks.length !== 1 || !seen.clicks[0].includes(NAME)) fail(`expected one click on the ${NAME} row`);
      // GitHub's anchor for a file is the hash of its path: the run must have landed on this file's diff.
      const path = String((await download("https://github.com/react/react/pull/13509.diff")).body).match(new RegExp(`^diff --git a/(\\S*${NAME})`, "m"))?.[1];
      if (!path || !entry.message.includes(`#diff-${sha256(path)}`)) fail(`run 1 did not land on the diff of ${path || NAME}`);
      return;
    }
    if (!seen.removed) fail("break did not happen: nothing naming the file was removed");
    if (entry.ok) fail("the run finished with the row gone");
    // Any other stop (an earlier step, another cause) proves nothing about the missing row.
    const wrong = wrongStop(entry, { target: /strip-unused-imports\.js/, reason: /^(ambiguous|not_found):/ });
    if (wrong) fail(`break not exercised: ${wrong}`);
    if (seen.clicks.length) fail(`the run clicked something: ${seen.clicks.join(" / ")}`);
  },
  async cleanup() { await stop?.(); },
});
