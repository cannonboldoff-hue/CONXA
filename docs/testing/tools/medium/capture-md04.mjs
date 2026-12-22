// Captures what MD-04 asks for: the date popup's wrapper id and the month box's class and data-month, on opening and after "Next month".
// Usage: node capture-md04.mjs <cdpPort>. Opens the Calendar editor in the Google site tab, saves nothing.
import { connect, sleep } from "../easy/lib.mjs";
const app = await connect(Number(process.argv[2]));
const tab = await app.siteTab("Google", /google\.com/);
try {
  const p = tab.page;
  await p.goto("https://calendar.google.com/calendar/u/0/r/eventedit");
  await p.locator("#xStDaIn").first().waitFor({ timeout: 30000 });
  await sleep(2000);
  const dump = (label) => p.evaluate((label) => {
    const box = document.querySelector("#xStDaIn");
    const out = { label, popups: [] };
    for (const m of document.querySelectorAll("[data-month], .mkaajd, .Q4y17, .iGiNKd")) {
      let w = m; const chain = [];
      while (w && w !== document.body) { chain.push(`${w.tagName.toLowerCase()}#${w.id}.${(w.className || "").toString().replace(/\s+/g, ".")}[dm=${w.getAttribute("data-month")}]`); w = w.parentElement; if (chain.length > 8) break; }
      out.popups.push(chain.join(" < "));
    }
    out.ids = [...document.querySelectorAll("[id^=c]")].filter((e) => /^c\d+$/.test(e.id) && e.getBoundingClientRect().height > 0).map((e) => e.id);
    return out;
  }, label);
  await p.locator("#xStDaIn").first().click();
  await sleep(2500);
  console.log(JSON.stringify(await dump("opened"), null, 1));
  await p.locator('button[aria-label="Next month"]').locator("visible=true").first().click();
  await sleep(2000);
  console.log(JSON.stringify(await dump("after Next month"), null, 1));
} finally {
  await tab.close().catch(() => {});
}
process.exit(0);
