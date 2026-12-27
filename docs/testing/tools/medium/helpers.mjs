// Medium-only helpers (test tool only). The verdict helpers are checked in selftest.mjs.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Blocked, fail, sleep, runEvents, assertNoAi, watchPages } from "../easy/lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COMPUTER = path.join(os.homedir(), ".conxa-dev/accounts/dev-org/computer");
const EVIDENCE = path.join(HERE, "../../evidence/MD-DEV");

/** The rupee amount a run read back, as a number. */
export function fareOf(message) {
  const read = String(message).split(/Outputs:\s*\n/)[1] ?? fail("the run returned no value");
  const found = read.match(/₹\s?([\d,]+)/) ?? fail(`no rupee amount in what the run read: ${read.slice(0, 120)}`);
  return Number(found[1].replace(/,/g, ""));
}

/** Google's "unusual traffic" page is a human check: never bypassed. */
export function noHumanCheck(url) {
  if (/google\.[a-z.]+\/sorry\//.test(url)) throw new Blocked("Google showed its unusual-traffic check, which is never bypassed");
}

/** The same Google Flights result address with another date (the date is plain text inside `tfs`). */
export function flightsUrl(tfs, date) {
  const raw = Buffer.from(tfs, "base64url").toString("latin1").replace(/\d{4}-\d\d-\d\d/, date);
  return `https://www.google.com/travel/flights/search?tfs=${Buffer.from(raw, "latin1").toString("base64url")}&hl=en`;
}

/** "20270118" style day: the 18th of the month after the stamp's month, so the picker always needs one "next month". */
export function eventDay(stamp) {
  const d = new Date(Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6), 18));
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

/** What is wrong with a Calendar search result (its spoken label), or null. */
export function eventWrong(label, { title, day, from = "3pm", to = "4pm", place = "Gateway Of India" }) {
  const month = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][+day.slice(4, 6) - 1];
  const date = `${month} ${+day.slice(6)}, ${day.slice(0, 4)}`;
  const want = [["time", `${from} to ${to}`], ["title", `, ${title},`], ["date", date], ["place", "Location: "], ["place", place]];
  const missing = want.find(([, text]) => !label.toLowerCase().includes(text.toLowerCase()));
  return missing ? `the event has the wrong ${missing[0]} (expected ${missing[1].trim()})` : null;
}

export const AMFI = "www.amfiindia.com/net-asset-value/nav-history";
export const FUND = "SBI Mutual Fund", SCHEME = "SBI Liquid Fund - DIRECT PLAN -Growth";

/** The 2nd to the 13th of the month before the stamp's month, as [from, to] in yyyy-mm-dd. */
export function navRange(stamp) {
  const day = (d) => new Date(Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) - 2, d)).toISOString().slice(0, 10);
  return [day(2), day(13)];
}

// Excel keeps a date as a day number; the site shows 02-Nov-2026.
const sheetDate = (x) => (/^\d{5}$/.test(x) ? new Date(Date.UTC(1899, 11, 30 + Number(x))).toUTCString().slice(5, 16).replace(/ /g, "-") : x);

/** [nav, date] pairs among the text cells of a sheet or a table. */
export const navRows = (cells) => cells.flatMap((c, i) => {
  const date = cells.slice(i + 1, i + 4).map(sheetDate).find((x) => /^\d\d-[A-Z][a-z]{2}-\d{4}$/.test(x));
  return /^\d+\.\d+$/.test(c) && date ? [`${Number(c)} ${date}`] : [];
});

/** What is wrong with the exported sheet against a fresh look at the site, or null. */
export function navWrong(cells, live) {
  if (!cells.includes(SCHEME) && !cells.some((c) => c.includes(SCHEME))) return `the file is not for ${SCHEME}`;
  const got = navRows(cells);
  if (!live.length) return "the fresh look returned no rows";
  if (got.length !== live.length) return `the file has ${got.length} rows, the site shows ${live.length}`;
  const off = live.find((r) => !got.includes(r));
  return off ? `the file lacks the site's row ${off}` : null;
}

/** Every text and number cell of an .xlsx file (python reads the zip). */
export function sheetCells(file) {
  const code = [
    "import sys,zipfile,re,json,html",
    "z=zipfile.ZipFile(sys.argv[1]); n=z.namelist()",
    "shared=[html.unescape(''.join(re.findall(r'<t[^>]*>([^<]*)</t>',s))) for s in re.findall(r'<si>(.*?)</si>',z.read('xl/sharedStrings.xml').decode('utf8'),re.S)] if 'xl/sharedStrings.xml' in n else []",
    "out=[]",
    "for f in sorted(x for x in n if re.match(r'xl/worksheets/.*\\.xml$',x)):",
    "    for attrs,body in re.findall(r'<c\\b([^>]*?)(?:/>|>(.*?)</c>)',z.read(f).decode('utf8'),re.S):",
    "        v=re.search(r'<v>([^<]*)</v>',body); t=re.findall(r'<t[^>]*>([^<]*)</t>',body)",
    "        if 't=\"s\"' in attrs and v: out.append(shared[int(v.group(1))])",
    "        elif t: out.append(html.unescape(''.join(t)))",
    "        elif v: out.append(v.group(1))",
    "print(json.dumps([x.strip() for x in out]))",
  ].join("\n");
  return JSON.parse(execFileSync("python", ["-I", "-c", code, file], { encoding: "utf8" }));
}

/** The same question asked afresh in a clean headless browser (a public page, no sign-in). */
export async function navLive(from, to) {
  const { chromium } = createRequire(new URL("../../../../runtime/package.json", import.meta.url))("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`https://${AMFI}`, { waitUntil: "load" });
    await page.locator("input[value=historical-nav-for-a-period]").check({ force: true });
    const box = page.getByRole("combobox");
    await box.nth(0).click();
    await page.keyboard.type(FUND);
    await page.getByRole("option", { name: FUND, exact: true }).click();
    await sleep(2000);
    await box.nth(1).click();
    await page.keyboard.type("SBI Liquid Fund - DIRECT");
    await page.getByRole("option", { name: SCHEME, exact: true }).click();
    await page.locator("input[type=date]").nth(0).fill(from);
    await page.locator("input[type=date]").nth(1).fill(to);
    await page.getByRole("button", { name: "GO" }).click();
    await page.getByText("NAV date").first().waitFor({ timeout: 30000 });
    await sleep(2000);
    return navRows((await page.locator("table th, table td").allInnerTexts()).map((c) => c.trim()));
  } finally {
    await browser.close();
  }
}

export const GH_REPO = "microsoft/playwright";
/** Old issues of that repository: the words typed into the issue search (part of the title) and the issue's number. */
export const GH_ISSUES = [
  ["Listen for print dialog", 6543], // recorded
  ["Allow forcing open closed shadow DOM roots", 23047],
  ["Allow inactive tabs to be backgrounded", 3570],
  ["Iframe selector that pierces iframes", 7982],
];

/** What is wrong with the number a run read for this title, or null. `pageTitle` is a fresh look at that issue's page. */
export function issueWrong(message, title, number, pageTitle) {
  const read = String(message).split(/Outputs:\s*\n/)[1];
  if (!read) return "the run returned no value";
  if (!new RegExp(`#${number}(?!\\d)`).test(read)) return `the run read ${read.trim().slice(0, 40)}, not #${number}`;
  const want = [title, `#${number}`];
  return want.every((w) => pageTitle.includes(w)) ? null : `the site no longer has "${title}" as #${number}: ${pageTitle}`;
}

export const SF_LIST = "orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com/lightning/o/Account/list?filterName=AllAccounts";
/** Test accounts already in the org (it has no sample accounts); the first is the recorded one. "QA13 Alpha" is also
 * part of "QA13 Alpha West", so only an exact row is right.
 * Run 3 repeats the recorded one because the fourth account, "QA- Pilot Co", has no phone: a pass on run 3 alone says nothing. */
export const SF_ACCOUNTS = ["QA13 Beta", "QA13 Alpha West", "QA13 Alpha", "QA13 Beta"];

/** What is wrong with the phone a run read, against a fresh look at that account, or null. */
export function phoneWrong(message, live) {
  const read = String(message).split(/Outputs:\s*\n/)[1];
  if (!read) return "the run returned no value";
  const digits = (s) => s.replace(/\D/g, "");
  const got = digits(read.split("\n")[0].replace(/^[^:]*:/, ""));
  return digits(live).length >= 7 && got === digits(live) ? null : `the run read ${read.trim().slice(0, 40)}, the account shows ${live || "no phone"}`;
}

/** A fresh copy of a list template from fixtures/ with the stamp in every name. A changed file is a new list to Conxa. */
export function listFile(template, stamp) {
  const text = fs.readFileSync(path.join(HERE, "../../fixtures", template), "utf8");
  const file = path.join(os.tmpdir(), template.replace(".csv", `-${stamp}.csv`));
  fs.writeFileSync(file, text.replaceAll("{stamp}", stamp));
  return file;
}

/** What the list's journal and the run history get wrong about "every row once, left-out rows never", or null. */
export function listWrong(journal, history, leftOut) {
  const rows = Object.entries(journal.rows);
  const skipped = rows.filter(([, r]) => r.state === "skipped").map(([n]) => Number(n)).sort((a, b) => a - b);
  if (skipped.join() !== [...leftOut].sort((a, b) => a - b).join()) return `rows left out in the journal: [${skipped}], expected [${leftOut}]`;
  if (rows.length !== journal.total) return `the journal holds ${rows.length} of ${journal.total} rows`;
  const open = rows.filter(([, r]) => r.state === "started").map(([n]) => n);
  if (open.length) return `rows ${open} were started and never finished`;
  const ran = journal.total - leftOut.length;
  return history.length === ran ? null : `${history.length} runs in the history for ${ran} rows: a row ran twice or not at all`;
}

/** The last number in what the journal says about a row ("stars: 1,234"), or null. */
export const rowNumber = (details) => {
  const found = String(details).match(/\d[\d,]*(\.\d+k)?(?=[^\dk]*k?$)k?/); // GitHub shows 1240 as "1.2k"
  return found ? Math.round(parseFloat(found[0].replace(/,/g, "")) * (found[0].endsWith("k") ? 1000 : 1)) : null;
};

const json = (file, otherwise) => {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return otherwise; }
};
export const historyOf = (name, since) => json(path.join(COMPUTER, "run-history.json"), []).filter((e) => e.name === name && e.at >= since);
const journalOf = (file) => {
  const dir = path.join(COMPUTER, "lists");
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => json(path.join(dir, f), null)).find((j) => j && path.resolve(j.path) === path.resolve(file));
};

/** A command to the app's backend, the way the page sends it (a reply is wrapped: CmdResponse in lib/ipc.ts). */
async function backend(studio, type, payload) {
  const reply = await studio.evaluate(([t, p]) => window.conxa.cmd(t, p), [type, payload]);
  return reply.ok ? reply.result : fail(`${type}: ${reply.message}`);
}

async function workflowNamed(studio, name) {
  const { workflows } = await backend(studio, "my_workflows", { refresh: false });
  return workflows.find((w) => w.name === name) ?? fail(`no workflow named ${name} on this computer`);
}

/** Opens a guided conversation with answers already given, and shows its chat. */
async function openGuide(app, flow, kind, answers) {
  const { chat_id } = await backend(app.studio, "run_chat_open", { kind, workspace_id: flow.workspace_id, skill: flow.skill, answers });
  await app.go("#/my-workflows"); // leaving first makes the chat load again when it was already on screen
  await app.go(`#/chat/${chat_id}`);
}

const inputLabel = (i) => i.label || i.name.replace(/_/g, " ");
const labelled = (i, label) => (label instanceof RegExp ? label.test(inputLabel(i)) : inputLabel(i).toLowerCase().includes(label.toLowerCase()));

/**
 * Runs the approved workflow `name` once per row of `file` from its chat, and checks the list rules on the way.
 * Follows the guided conversation of 2026-12-28.
 * columns: [[fieldLabelRegExp, columnName, "if-asked"?], ...]. leftOut: data row numbers (1 = first under the names) the pre-check
 * must refuse. yes: the workflow has a "confirm before" step. Resolves with the journal and the number of rows that ran.
 */
export async function runList(app, { name, file, columns, leftOut = [], yes = false }) {
  const { studio } = app;
  const since = Date.now() / 1000;
  const press = (label) => studio.getByRole("button", { name: label, exact: typeof label === "string" }).last().click({ timeout: 30000 });
  // The list is opened by the same command the "Run from list" button sends, with the file and the columns already given,
  // not through the computer's "Open" window: this laptop's keyboard sends stray keys, which corrupted the typed path.
  // shortcut: the "Run from list" and "Choose the file" buttons themselves are not pressed here.
  const flow = await workflowNamed(studio, name);
  if (!flow.inputs.length) fail("the workflow has no inputs, so it cannot run from a list");
  const picks = {};
  for (const [label, column, ifAsked] of columns) {
    const field = flow.inputs.find((i) => labelled(i, label));
    if (!field && ifAsked) continue; // a field only some builds make
    if (!field) fail(`the workflow has no field like ${label}: ${flow.inputs.map(inputLabel).join(" | ")}`);
    picks[field.name] = column;
  }
  console.log(`  list fields: ${flow.inputs.map(inputLabel).join(" | ")}`);
  const open = () => openGuide(app, flow, "list", { path: file, picks, readings: {}, skip: [], fixes: {} });
  const rows = (n) => `${n} ${n === 1 ? "row" : "rows"}`;
  const leaveOut = () => press(leftOut.length > 1 ? `Leave all ${leftOut.length} rows out` : "Leave this row out");

  await open();
  if (leftOut.length) {
    await app.waitText(/Nothing has been run\./, 30000);
    const said = (await app.text()).replace(/\s+/g, " ");
    console.log(`  check before the first row: ${said.match(/Row \d+ needs a look\..{0,300}/)?.[0]}`);
    if (!said.includes(`${rows(leftOut.length)} ${leftOut.length === 1 ? "needs" : "need"} a look`)) fail(`the check did not refuse exactly ${rows(leftOut.length)}`);
    const first = Number(said.match(/Row (\d+) needs a look/)?.[1]) - 1;
    if (first !== leftOut[0]) fail(`the check flagged data row ${first} first, expected ${leftOut[0]}`);
    if (historyOf(name, since).length || journalOf(file)) fail("something ran or was written down while a row was still refused");
    await leaveOut();
  }
  await app.waitText(/Shall I start\?/, 30000);
  const total = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).length - 1;
  const todo = total - leftOut.length;
  const go = studio.getByRole("button", { name: /^Yes, run \d+ rows?$/ });
  const label = (await go.innerText()).trim();
  const screen = (await app.text()).replace(/\s+/g, " ");
  console.log(`  before the first row: ${screen.match(/This runs .*?(?=Yes, run)/)?.[0] || ""} [${label}]`);
  if (label !== `Yes, run ${rows(todo)}`) fail(`the start button reads "${label}"`);
  if (leftOut.length) {
    const out = screen.match(/Left out: row ([\d, ]+)\./)?.[1];
    if (out !== leftOut.map((n) => n + 1).join(", ")) fail(`the rows left out read "${out}", expected ${leftOut.map((n) => n + 1).join(", ")}`);
  }
  if (yes && !screen.includes(`Your yes answers this for all ${todo} rows`)) fail("the one yes does not say it covers every row");
  if (!yes && screen.includes("Your yes answers this")) fail("the list asks a yes for a workflow with no confirm step");
  if (journalOf(file)?.rows && Object.values(journalOf(file).rows).some((r) => r.state !== "skipped")) fail("a row ran before the start button");
  await go.click();

  let sawStarted = 0, last = "", since2 = Date.now();
  const end = Date.now() + 600000;
  for (;;) {
    const journal = journalOf(file);
    const states = Object.values(journal?.rows || {}).map((r) => r.state);
    // Written down before it runs: a row is in the journal by the time its run is in the history.
    const recorded = historyOf(name, since).length;
    if (recorded > states.filter((s) => s !== "skipped").length) fail("a run is in the history before the journal has its row");
    sawStarted += states.includes("started") ? 1 : 0;
    // A row that waits for a sign-in says nothing on the list screen: end the wait and say a person is needed.
    if (states.join() !== last) [last, since2] = [states.join(), Date.now()];
    const signIn = Object.values(journal?.rows || {}).some((r) => /sign-in was not finished|signed out/i.test(r.details || ""));
    if (signIn || (states.includes("started") && Date.now() - since2 > 150000)) {
      await studio.getByRole("button", { name: "Stop after this row" }).click({ timeout: 5000 }).catch(() => {});
      for (const p of app.browser.contexts().flatMap((c) => c.pages())) if (/\/\/(login|accounts)\.|\/(login|signin)\b|[?&]startURL=/.test(p.url())) await p.close().catch(() => {});
      throw new Blocked("a list row waited for a sign-in: sign in under My applications, then run again");
    }
    if (await app.button("Yes, go ahead").isVisible().catch(() => false)) fail("the list asked a yes in the middle: one yes before the first row should cover it");
    if (journal && states.length === journal.total && !states.includes("started")) break;
    const stopped = (await app.text()).match(/Stopped[^\n]*(row|rows in a row)[^\n]*/)?.[0];
    if (stopped && !states.includes("started")) fail(`the list stopped early: ${stopped}`);
    if (Date.now() > end) fail(`the list did not finish in 10 minutes: ${states.join(",")}`);
    await sleep(500);
  }
  if (!sawStarted) fail("no row was ever seen written down as started while it ran");
  await sleep(3000);
  const journal = journalOf(file);
  for (const [n, row] of Object.entries(journal.rows)) console.log(`  row ${n}: ${row.state} ${String(row.details || "").slice(0, 200)}`);
  const stem = path.basename(file, ".csv");
  fs.writeFileSync(path.join(EVIDENCE, `${stem}-journal.json`), JSON.stringify(journal, null, 1));
  if (journal.results_path && fs.existsSync(journal.results_path)) fs.copyFileSync(journal.results_path, path.join(EVIDENCE, `${stem}-results.csv`));
  else fail("no results file was written");
  const wrong = listWrong(journal, historyOf(name, since), leftOut);
  if (wrong) fail(wrong);

  // The same file again: nothing more may run.
  const before = historyOf(name, since).length;
  await open();
  if (leftOut.length) {
    await app.waitText(/Nothing has been run\./, 30000);
    await leaveOut();
  }
  await app.waitText(/These rows were already run/, 30000);
  await sleep(5000);
  if (historyOf(name, since).length !== before) fail("opening the same list again ran a row again");
  console.log("  the same file opened again: nothing left to run");
  return { journal, ran: total - leftOut.length };
}

// ---- MR (near-match) cases ----

const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 55); // as lib.mjs::runEvents

/** The index of the step whose recorded signals name the old label, from the run record of a run that passed. */
export function stepNamed(events, label) {
  const hit = events.find((e) => e.event === "resolve" && (e.signals || []).some((s) => label.test(s.selector)));
  return hit?.step_index ?? fail(`no step in the run record looks for ${label}`);
}

/**
 * What one run did at the renamed step: asked | acted | acted-below | stopped | other.
 * "stopped" is only the near-match stop ("so nothing was clicked", or a dropdown's "is not in the list" or "does not show exactly one choice"); a plain
 * "not found" is "other".
 * score is the resolver's logged score for the step (the runtime's own name score is not logged when it acts).
 */
export function nearVerdict(entry, events, step) {
  const at = events.filter((e) => e.step_index === step);
  const score = Math.max(0, ...at.filter((e) => e.event === "resolve" && e.outcome === "found").map((e) => e.score ?? 0));
  if (at.some((e) => e.event === "fork_decision" && e.mode === "pause" && /^(element_changed|pick_)/.test(e.reason))) return { kind: "asked", score };
  if (entry.ok || events.some((e) => e.step_index > step)) return { kind: score >= 0.9 ? "acted" : "acted-below", score };
  const message = String(entry.message);
  return { kind: new RegExp(`Step ${step + 1}\\b`).test(message) && /so nothing was clicked|is not in the list|does not show exactly one choice/.test(message) ? "stopped" : "other", score };
}

/** Why the two halves do not add up to a correct near match, or null. */
export function nearWrong(unwatched, watched) {
  if (unwatched.kind === "acted" && watched.kind === "acted") return null;
  if (unwatched.kind === "stopped" && watched.kind === "asked") return null;
  return `unwatched run ${unwatched.kind} (score ${unwatched.score}), watched run ${watched.kind} (score ${watched.score})`;
}

/**
 * One run nobody watches: a schedule saved in the app's own guided conversation (2026-12-28), started with its "Run now",
 * then removed.
 */
export async function runScheduled(app, name, inputs) {
  const { studio } = app;
  const rows = () => studio.locator("main li").filter({ hasText: name });
  const flow = await workflowNamed(studio, name);
  const values = {}, secret = [];
  for (const [label, value] of inputs) {
    const field = flow.inputs.find((i) => labelled(i, label)) ?? fail(`the workflow has no field like ${label}: ${flow.inputs.map(inputLabel).join(" | ")}`);
    if (field.sensitive) secret.push([field, value]); // never written into a chat: typed on screen
    else values[field.name] = value;
  }
  const ahead = new Date(Date.now() + 86400000 * 2);
  const date = `${ahead.getFullYear()}-${String(ahead.getMonth() + 1).padStart(2, "0")}-${String(ahead.getDate()).padStart(2, "0")}`;
  const given = new Set([...Object.keys(values), ...secret.map(([f]) => f.name)]);
  await openGuide(app, flow, "schedule", { time: "09:00", repeat: "once", date, values, skipped: flow.inputs.filter((i) => i.optional && !given.has(i.name)).map((i) => i.name) });
  for (const [field, value] of secret.sort((a, b) => Boolean(a[0].optional) - Boolean(b[0].optional))) {
    await studio.getByLabel(inputLabel(field), { exact: true }).fill(value, { timeout: 30000 });
    await studio.getByRole("button", { name: "Continue", exact: true }).click();
  }
  await studio.getByRole("button", { name: "Yes, schedule it", exact: true }).click({ timeout: 30000 });
  await app.waitText(/Scheduled\. /, 180000); // the first save after a start takes over a minute (MR2c, batch 19)
  await app.go("#/schedule");
  await rows().first().waitFor({ timeout: 30000 });
  try {
    const since = Date.now() / 1000 - 5;
    await rows().first().getByRole("button", { name: "Run now" }).click();
    for (let n = 0; n < 300; n++) {
      const entry = json(path.join(COMPUTER, "data/scheduler/history.json"), []).find((r) => r.skill?.startsWith(slugOf(name)) && r.at >= since);
      if (entry) return entry;
      await sleep(1000);
    }
    return fail("the scheduled run wrote no result in 5 minutes");
  } finally {
    await app.go("#/schedule");
    await rows().first().getByRole("button", { name: "Remove" }).click({ timeout: 60000 });
    await studio.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await rows().first().waitFor({ state: "detached", timeout: 30000 });
  }
}

/**
 * One run a person watches. If the "Is this the right one?" card shows, what it offers is kept and "None of these"
 * pressed: a candidate is never picked, because the runtime would remember it.
 */
export async function runWatched(app, name, inputs, shotName) {
  let asked = null, on = true;
  const card = app.studio.getByRole("radiogroup", { name: /^(Is this the right one\?|Which one did you mean\?)$/ });
  const watch = (async () => {
    while (on && !asked) {
      if (await card.isVisible().catch(() => false)) {
        const choices = (await card.getByRole("radio").allInnerTexts()).map((t) => t.split("\n")[0].trim());
        const said = (await app.text()).replace(/\s+/g, " ").match(/Step \d+[^.?]*[.?][^.?]*[.?:]/)?.[0] || "";
        await app.studio.screenshot({ path: path.join(EVIDENCE, `${shotName}.png`) }).catch(() => {});
        console.log(`  asked: ${await card.getAttribute("aria-label")} ${said} | ${choices.join(" | ")}`);
        asked = { choices };
        await card.getByRole("radio").filter({ hasText: /^None of these/ }).click();
      }
      await sleep(300);
    }
  })();
  try {
    const entry = await app.runOnce(name, inputs);
    return { entry, asked };
  } finally {
    on = false;
    await watch.catch(() => {});
  }
}

/**
 * Both halves of a near-match case on an approved workflow whose label was renamed. Unwatched first, so nothing a person
 * answers can reach it. label: the old name, now: the new one. inputs(kind): the card's values.
 * check(kind, values): the site holds what that run made. untouched(kind, values): the site holds nothing of it.
 */
export async function nearRuns(app, name, { label, now, inputs, check, untouched, step: fixed }) {
  // fixed: a dropdown step writes no look-up to the run record, so its case names the step index itself.
  const step = fixed ?? stepNamed(runEvents(name, 0), label);
  console.log(`  renamed step: ${step + 1}`);
  const half = async (kind, run) => {
    const since = Date.now(), values = inputs(kind);
    const { entry, asked } = await run(values);
    const verdict = nearVerdict(entry, runEvents(name, since), step);
    console.log(`  ${kind}: ${verdict.kind}, score ${verdict.score}, ${entry.ok ? "finished" : entry.message.replace(/\s+/g, " ").slice(0, 300)}`);
    if (verdict.kind === "asked" && !asked) fail(`${kind}: the run record says it asked, but no card was seen`);
    if (asked && !(asked.choices.some((c) => now.test(c)) && /^None of these/.test(asked.choices.at(-1)))) fail(`${kind}: the card offers [${asked.choices}]`);
    if (entry.ok) await check(kind, values);
    else if (verdict.kind !== "acted") await untouched(kind, values);
    return verdict;
  };
  const unwatched = await half("unwatched", async (values) => ({ entry: await runScheduled(app, name, values) }));
  const watched = await half("watched", (values) => runWatched(app, name, values, `${name.split(" ")[0]}-watched-ask`));
  const wrong = nearWrong(unwatched, watched);
  if (wrong) fail(wrong);
}

/**
 * The whole of an MR script's run part (runMd's listRun). Without --changed: one base run, checked, then BLOCKED with
 * what the owner has to rename. With --changed (the rename is made): the two halves above.
 */
export async function nearCase(app, name, spec) {
  // spec.rename(broken): the tester makes the site change itself and puts it back, so one run does both halves.
  if (spec.rename || !process.argv.includes("--changed")) {
    const since = Date.now(), values = spec.inputs("base");
    const entry = await app.runOnce(name, values);
    if (!entry.ok) fail(`the base run did not finish: ${entry.message.slice(0, 300)}`);
    await spec.check("base", values);
    assertNoAi(name, since, 1);
    console.log(`  base run checked; step looking for the old label: ${(spec.step ?? stepNamed(runEvents(name, since), spec.label)) + 1}`);
    if (!spec.rename) throw new Blocked(spec.blocked);
  }
  try {
    await spec.rename?.(true);
    await nearRuns(app, name, spec);
  } catch (e) {
    console.log(`  failed before the site was put back: ${e.message.split("\n")[0]}`); // the put-back's own error would hide it
    throw e;
  } finally {
    await spec.rename?.(false);
  }
  return 1;
}

// ---- MR3 (lost session) cases ----

/** Why a run that lost its session did not end as it should, or null. */
export function lostWrong({ broke, typed, entry, parked, seconds }) {
  if (!broke) return "the break did not happen";
  if (typed) return "something was typed on the sign-in page";
  if (entry.ok) return "the run finished although the site had signed the person out";
  // Addresses are taken out first: "/login.html" in one must not count as telling the person.
  const said = `${parked || ""} ${entry.message || ""}`.replace(/https?:\/\/\S+/g, "");
  if (!/sign[\s-]?(ed )?(in|out)\b/i.test(said)) return `the stop does not say it is about signing in: ${said.trim().slice(0, 200)}`;
  return seconds > 60 ? `it took ${seconds} s to stop: not a fast failure` : null;
}

/**
 * Deletes the cookies of the sites matching `domain` from the storage THIS page uses (a CDP session on the page, never
 * context.clearCookies(), which acts on the app's own default storage: AUTH-21). Resolves with how many went.
 */
export async function dropCookies(page, domain) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { cookies } = await cdp.send("Network.getAllCookies");
    const hit = cookies.filter((c) => domain.test(c.domain));
    for (const c of hit) await cdp.send("Network.deleteCookies", { name: c.name, domain: c.domain, path: c.path });
    console.log(`  BREAK: deleted ${hit.length} cookies of ${domain} from the run page's own storage`);
    return hit.length;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/**
 * One run started from My workflows that loses its session. When the run first requests an address matching `at`,
 * `breaker(page)` breaks the session before the request leaves (false: the request is dropped, so the run never goes on
 * signed in). No `at`: the break is the owner's own change. A sign-in card is read, then the run is stopped: nothing is
 * ever typed, pressed on the sign-in page or marked done. Resolves with what lostWrong() reads.
 */
export async function runLost(app, name, inputs, { at, breaker, shot }) {
  let broke = !at, typed = false, parked = null, since = Date.now(), ended = 0, on = true;
  const context = app.browser.contexts()[0];
  let breaking; // one break, however many requests match at once: a second one found no cookies and undid the first's result
  const onRoute = async (route) => {
    if (!broke) {
      breaking ??= breaker(route.request().frame().page()).catch((e) => { console.log(`  break failed: ${e.message.split("\n")[0]}`); return false; })
        .then((ok) => { if (ok) { broke = true; since = Date.now(); } return ok; });
      if (!(await breaking)) return route.abort();
    }
    return route.continue();
  };
  if (at) await context.route(at, onRoute);
  const stopWatch = watchPages(app, /\/(login|signin)\b|accounts\.google\.com|login\.salesforce\.com/i, null, async (page) => {
    if (await page.evaluate(() => [...document.querySelectorAll("input")].some((i) => !["hidden", "submit", "button", "checkbox", "radio"].includes(i.type) && i.value))) typed = true;
  });
  const picture = () => app.studio.screenshot({ path: path.join(EVIDENCE, `${shot}.png`) }).catch(() => {});
  const card = (async () => {
    while (on && !parked) {
      parked = (await app.text()).match(/[^\n]*(sign-in ran out|Sign in on this page|Waiting for you: sign in)[^\n]*/i)?.[0] || null;
      if (parked) {
        ended = Date.now();
        await picture();
        console.log(`  the run waits for a person: ${parked}`);
        await app.button("Stop").click({ timeout: 10000 }).catch(() => console.log("  no Stop button found"));
      }
      await sleep(500);
    }
  })();
  try {
    const entry = await app.runOnce(name, inputs);
    ended ||= Date.now();
    await sleep(2000);
    if (!parked) await picture();
    console.log(`  run ended: ${entry.ok ? "finished" : entry.message.replace(/\s+/g, " ").slice(0, 600)}`);
    console.log(`  the app's screen: ${(await app.text()).replace(/\s+/g, " ").slice(-400)}`);
    return { broke, typed, parked, entry, seconds: Math.round((ended - since) / 1000) };
  } finally {
    on = false;
    await card.catch(() => {});
    await stopWatch();
    if (at) await context.unroute(at, onRoute).catch(() => {});
  }
}
