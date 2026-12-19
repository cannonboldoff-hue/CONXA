// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Easy W8 (recorded as W8b): create a Jira ticket with title, description and label in space KAN.
// Usage: node W8.mjs <cdpPort> [--runs-only] [--runs=N]
// The LAST run happens with the Create dialog defaulting to a throwaway space (made and deleted here); it must still land in KAN.
// Every ticket made here carries this run's date-time and is deleted at the end. Needs Jira signed in on the Operations group page.
import { runCase, sleep, fail } from "./lib.mjs";

const SITE = "kirannandi010.atlassian.net";
const LABEL = "QA-EZ-F4";
const title = (stamp, n) => `QA-EZ-F4-W8b ${n} ticket ${stamp}`;
const desc = (stamp, n) => `QA-EZ-F4-W8b ${n} description ${stamp}`;
let other; // key of the throwaway space, while it exists

async function withJira(app, work) {
  const tab = await app.siteTab("Jira", /atlassian/);
  try {
    await tab.page.goto(`https://${SITE}/jira/for-you`);
    await sleep(3000);
    return await work(tab.page);
  } finally {
    await tab.close();
  }
}

const api = (page, url, method = "GET", body) => page.evaluate(async ([url, method, body]) => {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json", "X-Atlassian-Token": "no-check" }, body });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}, [url, method, body && JSON.stringify(body)]);

const recent = async (page) => (await api(page, "/rest/api/3/search/jql?jql=created%20%3E%3D%20-1d%20order%20by%20created%20desc&maxResults=100&fields=summary,project,labels,description")).body.issues;

// The Space the Create dialog starts on, read from a fresh dialog.
async function defaultSpace(page) {
  await page.getByRole("button", { name: /^Create$/ }).first().click();
  const space = page.locator('[role="dialog"] button[aria-label^="Space:"]').first();
  await space.waitFor({ timeout: 30000 });
  await sleep(2000);
  const label = await space.getAttribute("aria-label");
  await page.keyboard.press("Escape");
  await sleep(2000);
  return label;
}

async function moveDefault(page, stamp) {
  const key = `QAEZ${stamp.slice(-6)}`;
  const me = (await api(page, "/rest/api/3/myself")).body.accountId;
  const made = await api(page, "/rest/api/3/project", "POST", {
    key, name: `QA-EZ-F4-other ${stamp}`, leadAccountId: me, projectTypeKey: "software",
    projectTemplateKey: "com.pyxis.greenhopper.jira:gh-simplified-agility-kanban",
  });
  if (made.status !== 201) fail(`making the throwaway space answered ${made.status}: ${JSON.stringify(made.body).slice(0, 200)}`);
  other = key;
  console.log(`  space made: ${key} "QA-EZ-F4-other ${stamp}"`);
  await page.goto(`https://${SITE}/browse/${key}`);
  await sleep(5000);
  console.log(`  Create in the new space starts on: ${await defaultSpace(page)}`);
  await page.goto(`https://${SITE}/jira/for-you`);
  await sleep(4000);
  const now = await defaultSpace(page);
  if (!now.includes(`(${key})`)) fail(`setup: the Create dialog still starts on "${now}", so a run would not test the moved default`);
  console.log(`  default moved: Create now starts on "${now}"`);
}

await runCase({
  id: "W8b",
  title: "create ticket",
  approvedName: "QA-EZ-F4-W8b create ticket",
  choices: [/^Always this/i, "No, just do it", "Create the new label", /^Stop and (tell me|report)/i, /No, that only happened once/i],
  prefilled: [/^Space: always/i],
  vary: [/summary|title/i, /description/i], // the label stays fixed
  proof: "Created Task",
  runs: 4, // three, plus the moved-default one
  inputs: (n, stamp) => [[/summary|title/i, title(stamp, `run${n}`)], [/description/i, desc(stamp, `run${n}`)]],
  async record(app, stamp) {
    await app.address(`${SITE}/jira/for-you`);
    const page = app.recPage();
    await app.realClick(page.getByRole("button", { name: /^Create$/ }).first());
    const dialog = page.locator('[role="dialog"]').first();
    await dialog.locator("#summary-field").waitFor({ timeout: 45000 });
    await sleep(3000);
    const space = await dialog.locator('button[aria-label^="Space:"]').getAttribute("aria-label");
    if (!space.includes("(KAN)")) fail(`setup: the Create dialog starts on "${space}", not on KAN`);
    await app.realClick(dialog.locator("#summary-field"));
    await app.type(title(stamp, "rec"));
    await app.realClick(dialog.locator('[aria-label^="Description area"]'));
    await app.type(desc(stamp, "rec"));
    await app.markVaries("W8b rec tick");
    await app.realClick(dialog.locator('[data-testid="issue-create-commons.ui.pill-labels-field.labels-trigger"]'));
    await app.markVaries("W8b rec desc");
    await app.type(LABEL);
    await sleep(2000); // Jira's label list loads late
    await app.key("{ENTER}");
    await app.key("{ESC}");
    await app.realClick(dialog.locator('[data-testid="issue-create-modernised.ui.footer.create-button"]'));
    await dialog.waitFor({ state: "hidden", timeout: 45000 });
    await sleep(3000);
  },
  async beforeRun(app, n, count, stamp) {
    if (n === count) await withJira(app, (page) => moveDefault(page, stamp));
  },
  async check(_entry, _added, values, app) {
    const [want, text] = values.map((v) => v[1]);
    await withJira(app, async (page) => {
      let found = [];
      for (let tries = 0; tries < 6 && !found.length; tries++) {
        await sleep(3000); // Jira's search lags a little
        found = (await recent(page)).filter((i) => i.fields.summary === want);
      }
      if (found.length !== 1) fail(`${found.length} tickets titled "${want}"`);
      const { key, fields } = found[0];
      console.log(`  ticket (run): ${key} "${want}" in ${fields.project.key}, labels ${fields.labels.join(",") || "none"}`);
      if (fields.project.key !== "KAN") fail(`${key} is in ${fields.project.key}, not KAN`);
      if (!fields.labels.includes(LABEL)) fail(`${key} has no label ${LABEL}`);
      if (!JSON.stringify(fields.description).includes(text)) fail(`${key} does not hold the description`);
    });
  },
  async cleanup(app, stamp) {
    await withJira(app, async (page) => {
      for (const i of (await recent(page)).filter((x) => x.fields.summary.includes(stamp))) {
        console.log(`  delete ${i.key} "${i.fields.summary}" -> ${(await api(page, `/rest/api/3/issue/${i.key}`, "DELETE")).status}`);
      }
      if (other) console.log(`  delete space ${other} -> ${(await api(page, `/rest/api/3/project/${other}?enableUndo=false`, "DELETE")).status}`);
    });
  },
});
