// What BSE itself shows for a company and date range: the first announcement's PDF. No Conxa involved.
// Usage: node bse.mjs "<company>" <dd/mm/yyyy> <dd/mm/yyyy>
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../../../runtime/package.json"))("playwright");

export async function firstAttachment(company, from, to) {
  // Headful and off screen: the site does not answer a headless browser the same way.
  const browser = await chromium.launch({ headless: false, args: ["--window-position=-3000,-3000"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto("https://www.bseindia.com/corporates/ann.html", { waitUntil: "load", timeout: 60000 });
    for (const [id, value] of [["from", from], ["to", to]]) {
      await page.locator(`input#corporates-ann-${id}-date`).fill(value);
      await page.keyboard.press("Tab");
    }
    await page.locator("#smartSearchFeild").pressSequentially(company, { delay: 80 });
    const option = page.locator("#SearchQuotediv2 #ulSearchQuote2 li").first();
    await option.waitFor({ timeout: 30000 });
    await page.waitForTimeout(2000);
    const picked = (await option.innerText()).split("\n")[0].trim();
    await option.click();
    await page.locator("input[value=Submit]").click();
    await page.getByText(/Security Code:/).first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(3000);
    const link = page.locator("a.tablebluelink[href$='.pdf']").first();
    return { picked, label: await link.getAttribute("aria-label"), url: await link.evaluate((a) => a.href) };
  } finally {
    await browser.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = await firstAttachment(...process.argv.slice(2, 5));
  const head = await fetch(found.url, { method: "HEAD", headers: { "User-Agent": "Mozilla/5.0 (qa-replay)" } });
  console.log(found.picked, "|", head.headers.get("content-length"), "bytes |", found.label, "|", found.url);
}
