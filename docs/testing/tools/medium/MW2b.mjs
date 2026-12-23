// Replayed 2026-12-23: PASS.
// Medium MW2b: Salesforce, search an account in the Accounts list, open it in a new tab (Ctrl+click) and copy its phone.
// Usage: node MW2b.mjs <cdpPort> [--runs-only]. Three test accounts already in the org; nothing in Salesforce is changed.
// Every run searches another account. Needs Salesforce signed in on the Operations group page.
import { runMd, sleep, fail, Blocked } from "./md.mjs";
import { SF_LIST, SF_ACCOUNTS, phoneWrong } from "./helpers.mjs";

const link = (page, name) => page.getByRole("link", { name, exact: true }).locator("visible=true").first();
const phone = (page) => page.locator("lightning-formatted-phone").locator("visible=true").first();

async function search(app, page, name) {
  const box = page.getByPlaceholder("Search this list...");
  await box.waitFor({ timeout: 30000 }).catch(() => {});
  if (await page.locator('input[type="password"], input#username').count()) throw new Blocked("Salesforce is signed out: sign in under My applications and the Operations group page, then run again");
  return box;
}

await runMd({
  id: "MW2b",
  title: "account phone in a new tab",
  approvedName: "QA-MD-MW2b account phone in a new tab",
  choices: [/^Show it back to me/, /^Bring the value back/i, /^(A )?different\b/i, /\bdifferent\b.*\b(each|every) time/i, /^Different every time/, "Yes, show it", "Just report it back", /^Stop and show an error/i, /^Stop\b/i, /^No, always/i, /^No, that only happened once/i, /^No, just go ahead/i],
  vary: [new RegExp(SF_ACCOUNTS[0])],
  proof: "Account",
  untick: true,
  // Round 2 build: the result click is its own second input (MD-23), so both boxes get the account name.
  testInputs: () => [[/^Search this list/i, SF_ACCOUNTS[0]], [/^Account/i, SF_ACCOUNTS[0]]],
  inputs: (n) => [[/^Search this list/i, SF_ACCOUNTS[n]], [/^Account/i, SF_ACCOUNTS[n]]],
  async record(app) {
    const name = SF_ACCOUNTS[0];
    await app.address(SF_LIST);
    const page = app.recPage();
    await app.realClick(await search(app, page, name));
    await app.type(name);
    await app.key("{ENTER}");
    await sleep(5000);
    await app.realClick(link(page, name), undefined, "ctrlclick");
    await sleep(8000);
    await app.studio.locator('[role=tab]:visible').last().click();
    await sleep(3000);
    const opened = app.recPage();
    if (opened === page) fail("setup: Ctrl+click opened no new tab in the recording browser");
    const read = phone(opened);
    await read.waitFor({ timeout: 45000 });
    await sleep(3000);
    await app.button("Capture a value").click();
    await app.realClick(read);
    await app.waitText(/Will read “/, 30000);
  },
  // A test left waiting at "Is this the right one?" would block the next case. No option is ever picked: it would be kept.
  async cleanup(app) {
    await app.studio.getByText("End the test here", { exact: true }).last().click({ timeout: 3000 }).catch(() => {});
  },
  async check(entry, _added, values, app) {
    const name = values[0][1];
    const tab = await app.siteTab("Salesforce", /force\.com/);
    try {
      await tab.page.goto(`https://${SF_LIST}`);
      const box = await search(app, tab.page, name);
      await box.fill(name);
      await box.press("Enter");
      await sleep(5000);
      await link(tab.page, name).click();
      await phone(tab.page).waitFor({ timeout: 45000 });
      await sleep(3000);
      const live = (await phone(tab.page).innerText()).trim();
      const wrong = phoneWrong(entry.message, live);
      if (wrong) fail(`"${name}": ${wrong}`);
      console.log(`  "${name}": the run read ${live}`);
    } finally {
      await tab.close();
    }
  },
});
