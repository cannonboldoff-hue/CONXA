// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W5: search GitHub repositories and read the top 10 names and stars. Usage: node W5.mjs <cdpPort> [--runs-only]
// Needs GitHub signed in on the Operations group page.
import { runCase, download, outputRows, fail, Blocked } from "./lib.mjs";

const WORDS = ["selenium", "playwright", "puppeteer"];

await runCase({
  id: "W5",
  title: "GitHub repo search",
  approvedName: "QA-EZ-F4-W5 GitHub repo search",
  choices: ["Stop and report it", "Yes, show it", /^All /i],
  proof: "Filter by",
  inputs: (n) => [[/./, WORDS[(n - 1) % 3]]], // the workflow has one input: the search word
  async record(app) {
    await app.address("github.com");
    const page = app.recPage();
    if (!(await page.locator('meta[name="user-login"]').getAttribute("content"))) throw new Blocked("GitHub is signed out: sign in under the Operations group page, then run again");
    await app.realClick(page.locator('[data-telemetry-action="global.header.open_search"]:visible').first());
    await app.type(WORDS[0]);
    await app.key("{ENTER}");
    const first = page.locator('[data-testid="results-list"] h3 a').first();
    await first.waitFor({ timeout: 45000 });
    await app.button("Capture a table or list").click();
    await app.realClick(first);
    await app.waitText(/Will read a list back/, 30000);
    await app.markVaries(WORDS[0]);
  },
  async check(entry, _added, values) {
    const word = values[0][1];
    const rows = outputRows(entry);
    const html = (await download(`https://github.com/search?q=${word}&type=repositories`)).body.toString();
    const names = [...html.matchAll(/"hl_name":"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`).replace(/<[^>]+>/g, "")).slice(0, 10);
    const stars = [...html.matchAll(/"followers":(\d+)/g)].map((m) => Number(m[1])).slice(0, 10);
    if (rows.length !== 10 || names.length !== 10) fail(`${rows.length} rows read, the live page has ${names.length}`);
    // GitHub's live ranking drifts by a place or so: allow one name of the ten to differ.
    const found = names.map((n, i) => ({ n, stars: stars[i], row: rows.find((r) => r[0] === n) })).filter((x) => x.row);
    if (found.length < 9) fail(`only ${found.length} of the live top 10 for ${word} were read, first row "${rows[0][0]}"`);
    const starOff = found.filter((x) => !x.row.some((c) => {
      const m = c.match(/^([\d.,]+)(k?)$/);
      return m && Math.abs(Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1) - x.stars) <= Math.max(100, x.stars * 0.02);
    }));
    if (starOff.length) fail(`stars differ or are missing for ${starOff.map((x) => x.n).join(", ")}`);
    const same = names.filter((n, i) => rows[i][0] === n).length;
    console.log(`  ${word}: ${found.length}/10 names match the live search, ${same} in the same place, stars match`);
  },
});
