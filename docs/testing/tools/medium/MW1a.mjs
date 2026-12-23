// not replayed yet
// Medium MW1a: Google Flights, one way, two cities picked from suggestions and a date picked in the calendar,
// then read the cheapest fare. Usage: node MW1a.mjs <cdpPort> [--runs-only]
// The check looks the same route and date up again in a separate tab and compares the fare.
import { runMd, sleep, fail } from "./md.mjs";
import { fareOf, noHumanCheck, flightsUrl } from "./helpers.mjs";

const START = "https://www.google.com/travel/flights?hl=en";
// Mumbai to New Delhi, one way. Only the date inside is replaced.
const TFS = "CBwQAhooEgoyMDI3LTAxLTIxagwIAxIIL20vMDR2bXByDAgDEggvbS8wZGx2MEABSAFwAYIBCwj___________8BmAEC";
// A date a month ahead, so it is never today's default and is still on the calendar's first two months.
const day = (stamp) => {
  const d = new Date(Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) - 1, +stamp.slice(6, 8) + 32));
  return d.toISOString().slice(0, 10);
};

await runMd({
  id: "MW1a",
  title: "cheapest flight fare",
  approvedName: "QA-MD-MW1a cheapest flight fare",
  choices: [/^Always (the same|that) date/i, /^Always the \d+(st|nd|rd|th) of /i, /^Always \d+ \w+ \d{4}$/i, /^Same date (every|each) time/i, /^Always this/i, /same (place|one|thing) every time/i, "Yes, show it", "Just report it back", "No, just do it", /^No, always pick the same one/i, /^The cheapest flight/i, /^Stop and show an error/i, /^Stop and tell you/i, /^Stop\b/i, /^No, always/i, /^Only the one/i, /^No, just go ahead/i, /^No, that only happened once/i],
  vary: [],
  proof: "Cheapest",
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
  async check(entry, _added, _values, app) {
    const got = fareOf(entry.message);
    const date = day(entry.name.match(/\d{14}$/)[0]); // the workflow name carries the recording time
    const tab = await app.siteTab("Google", /google\.com/);
    try {
      const looks = [];
      for (let i = 0; i < 2 && !looks.includes(got); i++) {
        await tab.page.goto(flightsUrl(TFS, date));
        noHumanCheck(tab.page.url());
        const fare = tab.page.locator('[role=tab] [aria-label$="Indian rupees"]').first();
        await fare.waitFor({ timeout: 60000 });
        await sleep(6000);
        looks.push(Number((await fare.innerText()).replace(/\D/g, "")));
      }
      console.log(`  fare read by the run: ${got}; cheapest on a fresh look (${date}): ${looks.join(", ")}`);
      if (!looks.includes(got)) fail(`the run read ${got}, the site shows ${looks.join(" then ")} for Mumbai to New Delhi on ${date}`);
    } finally {
      await tab.close();
    }
  },
});
