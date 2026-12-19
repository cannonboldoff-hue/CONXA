// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W6: search Open Library and read the result list with each book's Read/Borrow button. Usage: node W6.mjs <cdpPort> [--runs-only]
import { runCase, download, outputRows, fail } from "./lib.mjs";

const WORDS = ["dracula", "frankenstein", "emma"];
const plain = (s) => s.replace(/&#39;/g, "'").replace(/&#34;|&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().toLowerCase();

await runCase({
  id: "W6",
  title: "Open Library search",
  approvedName: "QA-EZ-F4-W6 Open Library search",
  choices: ["Stop and report it", "Yes, show it"],
  proof: "Search Books",
  inputs: (n) => [[/./, WORDS[(n - 1) % 3]]], // the workflow has one input: the search word
  async record(app) {
    await app.address("openlibrary.org");
    const page = app.recPage();
    await app.realClick(page.locator('button[aria-label="Search"]').first()); // opens the search box, focus inside
    await app.type(WORDS[0]);
    await app.key("{ENTER}");
    const read = page.locator("li.searchResultItem a, li.searchResultItem button").filter({ hasText: /^\s*Read\s*$/ }).first();
    await read.waitFor({ timeout: 45000 });
    await app.button("Capture a table or list").click();
    await app.realClick(read);
    await app.waitText(/Will read a list back/, 30000);
    await app.markVaries(WORDS[0]);
  },
  async check(entry, _added, values) {
    const word = values[0][1];
    const rows = outputRows(entry).map((r) => plain(r.join(" · ")));
    const html = (await download(`https://openlibrary.org/search?q=${word}`)).body.toString();
    // Author cards use the same list class but have no book title.
    const live = html.split(/<li class="searchResultItem/).slice(1).map((li) => plain(li.match(/class="results"[^>]*>([^<]*)</)?.[1] || "")).filter(Boolean);
    if (rows.length !== 20 || live.length !== 20) fail(`${rows.length} rows read, the live page has ${live.length}`);
    const wrong = live.filter((t, i) => !rows[i].includes(t));
    if (wrong.length > 2) fail(`${wrong.length} of 20 rows do not hold the live title at that place, first: "${wrong[0]}"`);
    const bare = rows.filter((r) => !/\b(read|borrow|preview|locate|not in library|learn more)\b/.test(r));
    if (bare.length) fail(`${bare.length} rows have no Read/Borrow button text, first: "${bare[0].slice(0, 120)}"`);
    console.log(`  ${word}: 20 rows, ${20 - wrong.length} titles match the live page`);
  },
});
