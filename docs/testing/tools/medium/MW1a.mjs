// not replayed yet: record part. Rebuild, test, approve, runs and checks were replayed 2026-12-24 (--rebuild).
// Medium MW1a: Google Flights, one way, two cities picked from suggestions and a date picked in the calendar,
// then read the cheapest fare. Usage: node MW1a.mjs <cdpPort> [--runs-only | --rebuild="<workflow name>"]
// The check opens the run's own result address afresh and compares route, date and fare.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runMd, sleep, fail, watchPages } from "./md.mjs";
import { fareOf, noHumanCheck } from "./helpers.mjs";

const DATA = path.join(os.homedir(), ".conxa-dev/accounts/dev-org/data");
const START = "https://www.google.com/travel/flights?hl=en";
// A date a month ahead, so it is never today's default and is still on the calendar's first two months.
const day = (stamp) => {
  const d = new Date(Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) - 1, +stamp.slice(6, 8) + 32));
  return d.toISOString().slice(0, 10);
};

// The date a run is given: the recorded one is +32 days, so each run is in another month.
const plus = (stamp, n) => new Date(Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) - 1, +stamp.slice(6, 8) + n)).toISOString().slice(0, 10);
const asked = (stamp, i) => plus(stamp, [60, 100, 140][i - 1]);
const tfsText = (url) => (url.includes("tfs=") ? Buffer.from(new URL(url).searchParams.get("tfs"), "base64url").toString("latin1") : "");
const MUMBAI = "/m/04vmp", DELHI = "/m/0dlv0"; // the two places inside the result address (tfs)
let stopWatch, want, resultUrl; // what the run's own page showed

await runMd({
  id: "MW1a",
  title: "cheapest flight fare",
  approvedName: "QA-MD-MW1a cheapest flight fare",
  choices: ["No, it is different every time", /^A .*(date|day).*each time/i, /^A different date/i, /different date each time/i, "Yes, show it", "Just report it back", "No, just do it", /^No, always pick the same one/i, /^The cheapest flight/i, /^Stop and show an error/i, /^Stop and tell you/i, /^Stop\b/i, /same (place|one|thing) every time/i, /^No, always pick/i, /^Only the one/i, /^No, just go ahead/i, /^No, that only happened once/i],
  vary: [/date|departure/i],
  inputs: (n, stamp) => [[/date|departure/i, (want = asked(stamp, n))]],
  testInputs: (stamp) => [[/date|departure/i, plus(stamp, 75)]],
  async beforeRun(app) {
    resultUrl = "";
    stopWatch = watchPages(app, /google\.com\/travel/, null, async (page) => {
      noHumanCheck(page.url());
      if (page.url().includes("/search?tfs=")) resultUrl = page.url();
    });
  },
  proof: "Cheapest",
  // MD-37..41: a fresh build is untested and unapproved, opens Flights, and holds the typed check once.
  async built(_app, name) {
    const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
    const w = fs.readdirSync(path.join(DATA, "workflows")).filter((f) => f.endsWith(".json")).map((f) => read(`workflows/${f}`)).find((x) => x.name === name);
    const skill = fs.readFileSync(path.join(DATA, "skills", `${w.skill_id}.json`), "utf8");
    const checks = skill.match(/"target":\s*"Cheapest"/g)?.length || 0;
    console.log(`  built: start ${w.target_url} | signed_off ${w.signed_off} | last test ${w.last_test_status} | "Cheapest" checks ${checks}`);
    if (/secret|sgsync/.test(w.target_url) || !/google\.com\/travel\/flights/.test(w.target_url)) fail(`stored start address is ${w.target_url}`);
    if (w.signed_off || (w.last_test_status && w.last_test_status !== "never")) fail(`the new build still counts as ${w.signed_off ? "approved" : "tested"}`);
    if (checks !== 1) fail(`the final check "Cheapest" is there ${checks} times`);
  },
  untick: true,
  async record(app, stamp) {
    const date = day(stamp);
    await app.address(START);
    const page = app.recPage();
    noHumanCheck(page.url());
    const one = (s, opts) => page.locator(s, opts).locator("visible=true").first();
    await app.realClick(one('[role=combobox]', { hasText: "Round trip" }));
    await app.realClick(one('[role=option]', { hasText: "One way" }));
    await app.realClick(one('input[aria-label^="Where from"]'));
    await app.type("Mumbai");
    await app.realClick(one('[role=option][aria-label^="Mumbai, Maharashtra"]'));
    await app.realClick(one('input[aria-label^="Where to"]'));
    await app.type("Delhi");
    await app.realClick(one('[role=option][aria-label="New Delhi"]'));
    await app.realClick(one('input[aria-label="Departure"]'));
    await sleep(3000);
    await app.realClick(one(`[data-iso="${date}"] [role=button]`));
    await app.realClick(one("[role=dialog] button", { hasText: "Done" }));
    await app.realClick(one("button", { hasText: /^Search$/ }));
    const fare = one('[role=tab] [aria-label$="Indian rupees"]');
    await fare.waitFor({ timeout: 60000 });
    noHumanCheck(page.url());
    await sleep(5000); // "Fetching results" settles
    await app.button("Capture a value").click();
    await app.realClick(fare);
    await app.waitText(/Will read “/, 30000);
  },
  // Route, date and fare: the run's own result address, opened afresh once (few loads: Google shows a robot check).
  async check(entry, _added, _values, app) {
    await stopWatch();
    const got = fareOf(entry.message), date = want;
    console.log(`  run said: ${entry.message.replace(/\s+/g, " ").slice(0, 200)}`);
    console.log(`  run result address: ${resultUrl || "(none seen)"}`);
    if (!resultUrl) fail("the run's result address was never seen, so the route is not verified");
    const inside = tfsText(resultUrl);
    console.log(`  address holds: date ${inside.match(/\d{4}-\d\d-\d\d/)?.[0]}, places ${inside.match(/\/m\/\w+|\b[A-Z]{3}\b/g)?.join(" > ")}`);
    if (!inside.includes(date)) fail(`asked for ${date}, the run's result address is for another date`);
    const [from, to] = [inside.indexOf(MUMBAI), inside.indexOf(DELHI)];
    if (from < 0 || to < from) fail("WRONG ROUTE: the run's result address is not Mumbai to New Delhi");
    const tab = await app.siteTab("Google", /google\.com/);
    try {
      await tab.page.goto(resultUrl);
      noHumanCheck(tab.page.url());
      const fare = tab.page.locator('[role=tab] [aria-label$="Indian rupees"]').first();
      await fare.waitFor({ timeout: 60000 });
      await sleep(6000);
      const box = (label) => tab.page.locator(`input[aria-label^="${label}"]`).first().inputValue({ timeout: 5000 });
      const shown = [await box("Where from"), await box("Where to"), await box("Departure")];
      const fresh = Number((await fare.innerText()).replace(/\D/g, ""));
      console.log(`  fresh look of that address: ${shown.join(" | ")} | cheapest ${fresh}; the run read ${got}`);
      const short = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
      if (!/Mumbai/.test(shown[0]) || !/Delhi/.test(shown[1])) fail(`WRONG ROUTE: the page shows ${shown[0]} to ${shown[1]}`);
      if (shown[2] !== short) fail(`asked for ${date}, the page shows "${shown[2]}"`);
      if (fresh !== got) fail(`the run read ${got}, the site shows ${fresh} for Mumbai to New Delhi on ${date}`);
    } finally {
      await tab.close();
    }
  },
});
