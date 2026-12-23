// Medium MW2a: GitHub, find one issue by title among the 40,000 of a large public repository and copy its number.
// Usage: node MW2a.mjs <cdpPort> [--runs-only]. Read only: nothing on GitHub changes.
// Every run searches another title, and several searches list other issues above the wanted one, so only a click that
// follows the typed title reads the right number.
import { runMd, sleep, fail, download } from "./md.mjs";
import { GH_REPO, GH_ISSUES, issueWrong } from "./helpers.mjs";

await runMd({
  id: "MW2a",
  title: "issue number by title",
  approvedName: "QA-MD-MW2a issue number by title",
  choices: [/^Different every time/, "Yes, show it", "Just report it back", /^Stop and show an error/i, /^Stop\b/i, /^No, always/i, /^No, that only happened once/i, /^No, just go ahead/i, /^No, just do it/i],
  vary: [new RegExp(GH_ISSUES[0][0])],
  proof: "Closed",
  untick: true,
  inputs: (n) => [[/./, GH_ISSUES[n][0]]],
  async record(app) {
    const [title, number] = GH_ISSUES[0];
    await app.address(`github.com/${GH_REPO}/issues`);
    const page = app.recPage();
    await app.realClick(page.locator("#issues-index-filter-input"));
    await app.key("^a");
    await app.type(title);
    await app.key("{ENTER}");
    const link = page.locator(`main li a[href$="/issues/${number}"]`);
    await link.waitFor({ timeout: 60000 });
    await sleep(3000);
    await app.realClick(link);
    const read = page.locator('h1 [class*="issueNumberText"]').locator("visible=true").first();
    await read.waitFor({ timeout: 30000 });
    await sleep(3000);
    await app.button("Capture a value").click();
    await app.realClick(read);
    await app.waitText(/Will read “/, 30000);
  },
  async check(entry, _added, values) {
    const title = values[0][1];
    const number = GH_ISSUES.find((i) => i[0] === title)?.[1] ?? fail(`no number known for "${title}"`);
    const { body } = await download(`https://github.com/${GH_REPO}/issues/${number}`);
    const wrong = issueWrong(entry.message, title, number, body.toString().match(/<title>([^<]*)<\/title>/)?.[1] || "");
    if (wrong) fail(wrong);
    console.log(`  "${title}": the run read #${number}`);
  },
});
