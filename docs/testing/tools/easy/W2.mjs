// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W2: read the 7-day Detailed Forecast table from weather.gov. Usage: node W2.mjs <cdpPort> [--runs-only]
import { runCase, download, fail } from "./lib.mjs";

const PAGE = "forecast.weather.gov/MapClick.php?lat=40.7146&lon=-74.0071";
const clean = (s) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

await runCase({
  id: "W2",
  title: "forecast table",
  approvedName: "QA-EZ-F4-W2 forecast table",
  choices: ["Same place every time", /^This same place/i,"Yes, show it", "Just report it back"],
  proof: "Detailed Forecast",
  async record(app) {
    await app.address(PAGE);
    await app.button("Capture a table or list").click();
    await app.realClick(app.recPage().locator("#detailed-forecast-body .forecast-text").nth(1));
    await app.waitText(/Will read a list back/, 30000);
  },
  async check(entry) {
    const out = entry.message.split(/Outputs:\s*\n\s*\w+: /)[1] || fail("the run returned no table");
    const got = JSON.parse(out.slice(0, out.lastIndexOf("]") + 1)).map((r) => Object.values(r).map(clean));
    const html = (await download(`https://${PAGE}`)).body.toString();
    const live = [...html.matchAll(/forecast-label[^>]*>(.*?)<\/div>\s*<div[^>]*forecast-text[^>]*>(.*?)<\/div>/gs)].map((m) => [clean(m[1]), clean(m[2])]);
    if (got.length < 12 || got.length !== live.length) fail(`${got.length} rows read, page has ${live.length}`);
    // The page can re-issue one row between the run and this fetch.
    const wrong = got.filter((r, i) => r.join("|") !== live[i].join("|"));
    if (wrong.length > 1) fail(`${wrong.length} rows differ from the page, first: ${wrong[0].join(" ")}`);
  },
});
