// Medium MW1b: Google Calendar, create an event with the date picker, the time list and a place suggestion, invite nobody.
// Usage: node MW1b.mjs <cdpPort> [--runs-only]. The guest box is never touched: its suggestions are the owner's contacts.
// The check opens Calendar's search for the run's own title only; every event this script made is deleted at the end.
// Needs Google signed in on the Operations group page.
import { runMd, sleep, fail } from "./md.mjs";
import { eventDay, eventWrong } from "./helpers.mjs";

const SEARCH = "https://calendar.google.com/calendar/u/0/r/search?q=";
const title = (stamp, n) => `QA-MD-MW1b ${n} ${stamp}`;
const rows = (page, text) => page.locator(`[role=main] [role=button][aria-label*="${text}"]`);

// Runs 1 to 3 ask for the 5th of three later months than the recorded one.
const monthsOn = (stamp, n) => new Date(Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) + n, 5)).toISOString().slice(0, 10).replace(/-/g, "");
const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
let want;

async function withCalendar(app, work) {
  const tab = await app.siteTab("Google", /google\.com/);
  try {
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}

async function search(page, text) {
  await page.goto(SEARCH + encodeURIComponent(text));
  await page.locator("[role=main]").first().waitFor({ timeout: 30000 });
  await sleep(4000);
  return rows(page, text);
}

await runMd({
  id: "MW1b",
  title: "calendar event",
  approvedName: "QA-MD-MW1b calendar event",
  choices: ["No, it is different every time", /^A .*(date|day).*each time/i, /^Same time, a different date/i, /different date each time/i, /^Yes, ask/i, "Yes, show it", /^Stop\b/i, /same (place|one|thing) every time/i, /^No, always pick/i, /^No, that only happened once/i],
  vary: [/QA-MD-MW1b rec/, /date/i],
  proof: "Event saved",
  untick: true,
  inputs: (n, stamp) => [[/title/i, title(stamp, `run${n}`)], [/date/i, iso((want = monthsOn(stamp, n + 1)))]],
  testInputs: (stamp) => [[/title/i, title(stamp, "test")], [/date/i, iso(monthsOn(stamp, 5))]],
  async record(app, stamp) {
    await app.address("calendar.google.com/calendar/u/0/r/eventedit");
    const page = app.recPage();
    const one = (s, opts) => page.locator(s, opts).locator("visible=true").first();
    await app.realClick(one("#xTiIn"));
    await app.type(title(stamp, "rec"));
    await app.realClick(one("#xStDaIn"));
    await app.realClick(one('button[aria-label="Next month"]'));
    await app.markVaries("MW1b rec");
    await app.realClick(one(`td[data-date="${eventDay(stamp)}"]`));
    await app.realClick(one("#xStTiIn"));
    await app.realClick(one("[role=option]", { hasText: /^3:00pm/ }));
    await app.realClick(one('input[aria-label="Add location"]'));
    await app.type("Gateway of India");
    await app.realClick(one("[role=option]", { hasText: /Gateway Of India.*Colaba/i }));
    await app.realClick(one("#xSaveBu"));
    await page.getByText("Event saved").first().waitFor({ timeout: 30000 });
    await sleep(3000);
  },
  async check(entry, _added, values, app) {
    const expect = { title: values[0][1], day: want };
    await withCalendar(app, async (page) => {
      let found = await search(page, expect.title);
      for (let tries = 0; tries < 4 && !(await found.count()); tries++) found = await search(page, expect.title);
      const count = await found.count();
      if (count !== 1) fail(`${count} events titled "${expect.title}"`);
      // The label and the bubble also hold the account's name: only the verdict is printed.
      const wrong = eventWrong(await found.first().getAttribute("aria-label"), expect);
      if (wrong) fail(`"${expect.title}": ${wrong}`);
      await found.first().evaluate((e) => e.click()); // the row is partly under other elements
      const bubble = page.locator("[role=dialog]:visible").last();
      await bubble.getByRole("button", { name: "Delete event" }).waitFor({ timeout: 15000 });
      if (/\d+ guests?\b/i.test(await bubble.innerText())) fail(`"${expect.title}" has guests`);
      console.log(`  event "${expect.title}": ${expect.day} 3pm to 4pm, with the place, no guests`);
    });
  },
  async cleanup(app, stamp) {
    await withCalendar(app, async (page) => {
      let left = await search(page, stamp);
      for (let deleted = 0; (await left.count()) && deleted < 10; deleted++) {
        const name = (await left.first().innerText()).match(/QA-MD-MW1b \w+ \d+/)?.[0];
        await left.first().evaluate((e) => e.click());
        await page.locator("[role=dialog]:visible").last().getByRole("button", { name: "Delete event" }).click({ timeout: 15000 });
        console.log(`  deleted the event "${name}"`);
        await sleep(3000);
        left = await search(page, stamp);
      }
      if (await left.count()) fail(`${await left.count()} events with ${stamp} are still there`);
    });
  },
});
