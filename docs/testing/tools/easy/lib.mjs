// Shared helpers for the replayable Easy cases (test tool only, no AI).
// Run a case: node docs/testing/tools/easy/W1.mjs <cdpPort> [--runs-only]
// Needs: the dev stack up, Conxa signed in to the Operations group, the screen unlocked and nobody using the mouse.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../../../runtime/package.json"))("playwright");
const ACCOUNT = path.join(os.homedir(), ".conxa-dev/accounts/dev-org");
const STATE = path.join(here, "state.json");

export const sleep = (ms) => new Promise((z) => setTimeout(z, ms));
export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
export class Blocked extends Error {}
export const fail = (msg) => { throw new Error(msg); };

export const download = async (url) => {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (qa-replay)" } });
  if (!r.ok) fail(`GET ${url} answered ${r.status}`);
  return { url: r.url, body: Buffer.from(await r.arrayBuffer()) };
};

const ps = (script, ...args) => {
  try {
    return execFileSync("powershell", ["-NoProfile", "-File", path.join(here, "..", script), ...args.map(String)], { encoding: "utf8" });
  } catch (e) {
    if (String(e.stdout).includes("ABORT")) throw new Blocked("Conxa is not the front window: leave the mouse and keyboard alone and run again");
    throw e;
  }
};

/** Why a run says nothing about the workflow because of the computer or the site, or null. */
export function blockedBy(entry) {
  const said = `${entry.kind || ""} ${entry.message || ""}`;
  if (/fault:page_size|not showing the page at its normal size|is minimized or hidden/i.test(said)) return "the page was not at its normal size (the Conxa window was minimized or hidden?): bring the window back, leave the computer alone and run again";
  if (/fault:human_check/.test(said)) return "the site showed a human check, which is never bypassed";
  return null;
}

/**
 * Why a stopped run is NOT the stop a case means to cause, or null when it is.
 * target: the recorded element of the intended click step (read from the failure's "Step intent" line).
 * reason: tried on "<kind>: <first line of the message>".
 */
export function wrongStop(entry, { target, reason }) {
  if (entry.ok) return "the run finished";
  const message = String(entry.message || "");
  const first = message.split("\n")[0];
  if (!/Step \d+ \(click\) failed/.test(first)) return `it did not stop at a click step: ${first.slice(0, 200)}`;
  const element = message.match(/^Step intent: .*?"target":(\{[^}]*\})/m)?.[1] || "";
  if (!target.test(element)) return `it stopped at another step (${element || "no step intent"}): ${first.slice(0, 160)}`;
  if (!reason.test(`${entry.kind || ""}: ${first}`)) return `it stopped for another reason (${entry.kind}): ${first.slice(0, 200)}`;
  return null;
}

/** What in a run's record says it did not get through cleanly: a missed or tied look-up, or a recovery retry. Empty for a clean run. */
export function uncleanEvents(events) {
  const retry = /^(recovery_attempt|transient_recovered|destructive_reidentify_skipped|terminal_failure|tier\d|layer)/;
  return [...new Set(events.map((e) => (e.event === "resolve" && e.outcome !== "found" ? `resolve:${e.outcome}` : retry.test(e.event) ? e.event : null)).filter(Boolean))];
}

/** Runs to do and whether that is enough for a pass. `required` is the playbook's number; --runs=N overrides, --no-break never passes. */
export function runsAsked(argv, required) {
  const flag = argv.find((a) => a.startsWith("--runs="))?.slice(7);
  if (flag !== undefined && !/^[1-9]\d*$/.test(flag)) fail(`--runs=${flag} is not a number of runs`);
  const count = Number(flag || required);
  const short = count < required ? `${count} of the ${required} runs a pass needs` : argv.includes("--no-break") ? "the break was switched off" : "";
  return { count, short };
}

/** True when the workflow `name` was not recorded at or after `since` (both hold a YYYYMMDDhhmmss stamp). */
export const stale = (name, since) => !(String(name || "").match(/(\d{14})$/)?.[1] >= since);

// A minimized window leaves the run page no size. Restored without taking the person's focus.
function shown() {
  const state = execFileSync("powershell", ["-NoProfile", "-File", path.join(here, "shown.ps1")], { encoding: "utf8" }).trim();
  if (state === "none") throw new Blocked("no Conxa window found: start the dev app");
  if (state === "minimized") throw new Blocked("the Conxa window is minimized and could not be brought back: restore it, then run again");
  if (state === "restored") console.log("  the Conxa window was minimized: brought back without taking the focus");
}

async function until(what, ms, probe) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await probe();
    if (v) return v;
    await sleep(1000);
  }
  return fail(`timed out after ${ms / 1000}s waiting for ${what}`);
}

export async function connect(port) {
  shown();
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const pages = () => browser.contexts().flatMap((c) => c.pages());
  const studio = pages().find((p) => /localhost:517\d|^app:|^file:/.test(p.url()));
  if (!studio) fail("Conxa window not found on that port");
  const recPage = () => pages().filter((p) => p !== studio && /^https?:/.test(p.url())).pop();
  const text = () => studio.locator("main").first().innerText().catch(() => "");
  const button = (name) => studio.locator("button:visible").filter({ hasText: new RegExp(`^\\s*${name}`) }).last();
  const waitText = (re, ms = 90000) => until(String(re), ms, async () => re.test(await text()));
  const go = async (hash) => { await studio.evaluate((h) => { location.hash = h; }, hash); await sleep(2000); };
  const front = () => ps("osinput.ps1", "focus");

  // A sign-in or check page means a person is needed.
  async function checkBlocked(page) {
    const url = page.url();
    const body = await page.locator("body").innerText().catch(() => "");
    if (/\/(login|signin|sessions\/)|accounts\.google\.com|\/challenge/i.test(url) || /Confirm access|verify you are (a )?human|CAPTCHA/i.test(body.slice(0, 3000))) {
      throw new Blocked(`a sign-in or check page is showing (${url.slice(0, 120)}; ${body.slice(0, 80).replace(/\s+/g, " ")}): sign in under the Operations group page, then run again`);
    }
  }

  // Real (trusted) mouse click on an element of the recorded page. The screen position is measured, never stored.
  // `op`: "ctrlclick" opens a link in a new tab.
  // `via`: hover this first and leave the mouse there, for a target that only shows while `via` is hovered.
  async function realClick(locator, via, op = "click") {
    const page = recPage();
    await (via || locator).scrollIntoViewIfNeeded();
    await sleep(800);
    front();
    const [l, t, r, b] = ps("winpos.ps1", windowHandle())
      .match(/before (-?\d+),(-?\d+),(-?\d+),(-?\d+)/).slice(1).map(Number);
    await page.evaluate(() => {
      window.__qaMouse = null;
      addEventListener("mousemove", (e) => { window.__qaMouse = [e.clientX, e.clientY]; }, true);
    });
    const probe = async (x, y) => {
      await page.evaluate(() => { window.__qaMouse = null; });
      ps("osinput.ps1", "move", x - 3, y - 3);
      ps("osinput.ps1", "move", x, y);
      await sleep(250);
      const at = await page.evaluate(() => window.__qaMouse);
      if (!at) throw new Blocked("the mouse did not reach the recording page (window covered or too small)");
      return { x, y, at };
    };
    const a = await probe(Math.round(l + (r - l) * 0.62), Math.round(t + (b - t) * 0.45));
    const c = await probe(Math.round(l + (r - l) * 0.9), Math.round(t + (b - t) * 0.8));
    const k = (c.at[0] - a.at[0]) / (c.x - a.x); // page px per screen px
    // Aim, ask the page where the pointer really is, correct, and click only once it is on the element.
    let { x, y, at } = c;
    for (const target of via ? [via, locator] : [locator]) {
      await target.waitFor({ timeout: 10000 });
      for (let tries = 0; ; tries++) {
        const box = await target.boundingBox();
        const dx = box.x + box.width / 2 - at[0], dy = box.y + box.height / 2 - at[1];
        if (Math.abs(dx) <= box.width / 3 && Math.abs(dy) <= box.height / 4) break;
        if (tries === 4) fail("could not put the mouse on the element");
        ({ x, y, at } = await probe(Math.round(x + dx / k), Math.round(y + dy / k)));
      }
    }
    ps("osinput.ps1", op, x, y);
    await sleep(2000);
  }
  const windowHandle = () => execFileSync("powershell", ["-NoProfile", "-Command", "(Get-Process electron | ? MainWindowHandle -ne 0 | select -First 1).MainWindowHandle"], { encoding: "utf8" }).trim();

  async function startRecording(name) {
    front();
    await studio.getByText("Builder", { exact: true }).first().click().catch(() => {});
    await sleep(1000);
    await studio.getByText("New workflow", { exact: true }).first().click();
    // Only the group is asked (not even that with one group); the script then names the workflow, so it can open it later.
    await studio.locator("main button").filter({ hasText: /^(Operations|Start recording)$/ }).first().click();
    await waitText(/Recording started/);
    const id = (await studio.evaluate(() => location.hash)).match(/\/w\/([^/?]+)/)[1];
    const renamed = await studio.evaluate(([workflow_id, n]) => window.conxa.cmd("update_workflow", { workflow_id, name: n }), [id, name]);
    if (!renamed.ok) fail(`could not name the workflow: ${renamed.message}`);
    await until("the recording browser", 60000, async () => recPage());
    await sleep(3000);
  }

  async function address(url) {
    const bar = studio.getByLabel("Address and search bar");
    await bar.click();
    await bar.fill(url);
    await bar.press("Enter");
    await until(`the page ${url}`, 45000, async () => recPage()?.url().includes(new URL(url.includes("://") ? url : `https://${url}`).host));
    await recPage().waitForLoadState("load").catch(() => {});
    await sleep(3000);
    await checkBlocked(recPage());
    await waitText(/Opened the .* page/, 30000);
  }

  // Real keyboard, into whatever realClick just focused.
  const type = async (textToType) => { ps("osinput.ps1", "type", textToType); await sleep(1500); };
  const key = async (k) => { ps("osinput.ps1", "key", k); await sleep(2000); };
  // Press "Changes each run?" on the recording card's row for this typed value (it shows once a later row exists).
  async function markVaries(word) {
    await studio.locator("main li").filter({ hasText: word }).locator("button").filter({ hasText: "Changes each run?" }).last().click({ timeout: 30000 });
    await sleep(1000);
  }

  async function open(name) {
    shown();
    await studio.getByText("Builder", { exact: true }).first().click();
    await sleep(1000);
    await studio.getByText(name, { exact: true }).first().click();
    await sleep(5000);
  }

  // Press "Build again" on an existing workflow and wait for the new build (no new recording).
  async function rebuild(name) {
    shown();
    await studio.getByText("Builder", { exact: true }).first().click();
    await sleep(1000);
    await studio.getByText(name, { exact: true }).first().click();
    await sleep(5000);
    const again = studio.locator("button:visible").filter({ hasText: /^\s*Build again\s*$/ });
    const failed = studio.getByText("Compile didn’t finish", { exact: true });
    const failedBefore = await failed.count();
    await again.last().click();
    // The button goes away while the build runs and comes back when it is over. Old "Test it" cards stay in the chat.
    await until("the rebuild to start", 30000, async () => !(await again.count()));
    console.log("  pressed: Build again");
    await until("the rebuild to end", 900000, async () => (await again.count()) || (await studio.locator("ul[role=radiogroup]:visible").count()));
    // A replaced card once stayed on screen and took an answer (MD-38): read the chat afresh, then wait for the new
    // build's own questions (they come minutes later), so an older "Test it" card is never taken for the result.
    await studio.reload();
    await sleep(5000);
    await studio.getByText("Builder", { exact: true }).first().click();
    await studio.getByText(name, { exact: true }).first().click();
    await sleep(5000);
    // "Build again" is offered only when nothing is running. A build may also ask nothing ("Test it"), or only for typed
    // words (its empty option list is not visible).
    await until("the new build's questions", 900000, async () => (await again.count()) && (
      (await studio.locator("ul[role=radiogroup]:visible, ul[role=group][aria-label]:visible").count())
      || (await studio.getByLabel(/^Or type words you should see/).last().isVisible().catch(() => false))
      || (await button("Test it").isVisible())));
    if ((await failed.count()) > failedBefore) fail("the rebuild did not finish: the old build is still what is on screen");
  }

  // Answer every card: `choices` are option texts to pick (string or RegExp), `proof` answers "How can we tell it worked?".
  // `prefilled`: options to tick on "already filled these in" (default none). `vary`: what to tick on "different every time" (default all).
  // `untick`: take off any pre-ticked words on "How can we tell it worked?" before typing (EZ-82).
  async function answerQuestions({ choices = [], proof, prefilled = [], vary = [/./], untick = false } = {}) {
    let typedCount = 0;
    await sleep(5000);
    const asked = new Set();
    const note = (t) => { if (!asked.has(t)) { asked.add(t); console.log(`  asked: ${t}`); } };
    await until("the build to finish", 900000, async () => {
      const typed = studio.getByLabel(/^Or type words you should see/);
      if (await typed.isVisible().catch(() => false)) {
        if (!proof) fail("asked how to tell it worked, but this case has no words for it");
        note("How can we tell it worked? (typed)");
        if (++typedCount > 2) fail(`the typed proof was refused: ${(await text()).slice(-300).replace(/\s+/g, " ")}`);
        if (untick) {
          // One at a time: the :checked list shrinks as each tick comes off.
          const ticked = studio.locator("main input[type=checkbox]:checked:enabled:visible");
          for (let left = await ticked.count(); left > 0; left--) await ticked.first().click();
        }
        // The card can re-draw between being seen and being typed in: then look again on the next round.
        if (!await typed.fill(proof, { timeout: 5000 }).then(() => true, () => false)) { typedCount--; return false; }
        await typed.press("Enter", { timeout: 5000 }).catch(() => null);
        // The card stays up while the answer is applied: wait it out, or the same card counts as a second ask.
        await typed.waitFor({ state: "hidden", timeout: 60000 }).catch(() => {});
        await sleep(4000);
        return false;
      }
      const group = studio.locator('ul[role=radiogroup]:visible, ul[role=group][aria-label]:visible').last();
      if (await group.count()) {
        const title = await group.getAttribute("aria-label");
        note(title);
        // Tick-many card: tick, then the arrow. "Which change each time?" takes all of them.
        if ((await group.getAttribute("role")) === "group") {
          const filled = /already filled/i.test(title);
          if (filled) console.log(`  options: ${(await group.locator("li").allInnerTexts()).map((t) => t.split("\n")[0]).join(" | ")}`);
          if (!filled || prefilled.length) {
            const wants = filled ? prefilled : /(each|every) time/i.test(title) ? vary : choices; // "which of these change / are different every time?"
            let ticked = 0;
            // "Different every time" comes with guesses pre-ticked: take the ticks off what this case keeps fixed.
            if (!filled && /(each|every) time/i.test(title)) {
              for (const li of await group.locator("li").all()) {
                const t = await li.innerText(), box = li.locator("input").first();
                if (!wants.some((w) => new RegExp(w).test(t)) && (await box.isChecked())) await box.click();
              }
            }
            for (const w of wants) {
              for (const li of await group.locator("li").filter({ hasText: w }).all()) {
                const box = li.locator("input").first();
                if (!(await box.isChecked())) await box.click();
                ticked++;
              }
            }
            if (!ticked && !/(each|every) time/i.test(title)) fail(`unexpected question "${title}" with options: ${(await group.innerText()).replace(/\s+/g, " ")}`);
          }
          await studio.getByRole("button", { name: "Continue", exact: true }).last().click();
          await until(`question "${title}" to close`, 60000, async () => !(await studio.getByRole("group", { name: title, exact: true }).count()));
          return false;
        }
        // One value only: a yes / no card, with the value's name on the list.
        const field = await group.getAttribute("data-field");
        if (field) {
          const yes = vary.some((w) => new RegExp(w).test(field));
          await group.locator("input").nth(yes ? 0 : 1).click();
          const go = studio.getByRole("button", { name: "Continue", exact: true }).last();
          if (await go.isVisible()) await go.click();
          await until(`question "${title}" to close`, 60000, async () => !(await studio.getByRole("radiogroup", { name: title, exact: true }).count()));
          return false;
        }
        // Last resort for "what if it does not happen?": stopping is what every case wants.
        const wanted = [...(/already filled/i.test(title) ? [/^none/i] : []), ...choices, /^Stop and (tell me|report)/i];
        for (const w of wanted) {
          const option = group.locator("li").filter({ hasText: w }).first();
          if (!(await option.count())) continue;
          await option.locator("input, label, button").first().click();
          // The last (or only) question waits for Continue.
          const go = studio.getByRole("button", { name: "Continue", exact: true }).last();
          if (await go.isVisible() && await go.isEnabled()) await go.click();
          await until(`question "${title}" to close`, 60000, async () => !(await studio.getByRole("radiogroup", { name: title, exact: true }).count()));
          return false;
        }
        // "Always this, or pick each time?" is worded differently from build to build: what a case does not vary
        // stays as recorded.
        const stays = group.locator("li").filter({ hasText: /stays exactly as you recorded it/i });
        if (!/already filled/i.test(title) && !vary.some((w) => String(w) !== "/./" && new RegExp(w).test(title)) && (await stays.count()) === 1) {
          console.log(`  kept as recorded: ${title}`);
          await stays.locator("input, label, button").first().click();
          await until(`question "${title}" to close`, 60000, async () => !(await studio.getByRole("radiogroup", { name: title, exact: true }).count()));
          return false;
        }
        fail(`unexpected question "${title}" with options: ${(await group.innerText()).replace(/\s+/g, " ")}`);
      }
      return button("Test it").isVisible();
    });
  }

  // testInputs: [[labelRegExp, value], ...] typed over the recorded values, for tasks that cannot repeat them.
  async function testAndApprove(testInputs = [], testWait = 300000) {
    shown();
    // The first press of "Test it" sometimes opens nothing (MD-02 family): press again, up to three times.
    for (let press = 1; press <= 3; press++) {
      await button("Test it").click();
      if (await button("Run test").waitFor({ timeout: 25000 }).then(() => true, () => false)) break;
      if (press === 3) fail("pressed Test it three times and no Run test button came");
      console.log(`  Test it press ${press} opened nothing: pressed again`);
    }
    for (const [label, value] of testInputs) {
      await button("Run test").waitFor({ timeout: 60000 });
      await studio.getByLabel(label).last().fill(value);
    }
    const tests = async () => (await text()).match(/Test inputs\s*·/g)?.length || 0;
    const before = await tests();
    await button("Run test").click();
    await until("the test result", testWait, async () => {
      await goAhead();
      await whichOne();
      // Only the newest card: an older failed or passed test stays in the chat, and shows until the new one arrives.
      if (await tests() <= before) return false;
      const t = (await text()).split("Test inputs").pop().replace(/Latest test failed/g, ""); // the status line under the chat
      const blocked = /Test failed|didn.t finish|couldn.t run|didn.t start/i.test(t) && blockedBy({ message: t.replace(/isn.t showing/, "is not showing") });
      if (blocked) throw new Blocked(blocked);
      const bad = t.match(/Test failed|didn.t finish|Couldn.t confirm it worked|Only part of it was done|The test (couldn.t run|didn.t start)/i);
      if (bad) fail(`the test failed: ${bad[0]}. ${t.match(/This step[^\n]*/)?.[0] || ""}`);
      return /Test passed/.test(t);
    });
    // The first press of "Approve" once changed nothing (MW3a, 2026-12-23): press again, and say so.
    for (let press = 1; press <= 3; press++) {
      await button("Approve").click();
      if (await waitText(/Approved and sent to your admin|Approved\. /, 60000).then(() => true, (e) => { if (press === 3) throw e; })) break;
      console.log(`  Approve press ${press} changed nothing: pressed again`);
    }
  }

  // The yes before a step that cannot be undone. The button carries a sub-label.
  async function goAhead() {
    const yes = button("Yes, go ahead");
    if (await yes.isVisible().catch(() => false)) await yes.click({ timeout: 5000 }).then(() => console.log("  pressed: Yes, go ahead"), () => {});
  }

  // "Which one did you mean?": the list shows the wanted choice twice. Always the "All Spaces" row.
  async function whichOne() {
    const row = studio.locator("button:visible, label:visible").filter({ hasText: /under .All Spaces./ }).last();
    if (await row.isVisible().catch(() => false)) await row.click({ timeout: 5000 }).then(() => console.log('  answered "Which one did you mean?": the All Spaces row'), () => {});
  }

  // A tab signed in like the recording browser, from the group page's "Open" button. For checks over the site's own API.
  async function siteTab(app, host) {
    shown();
    await studio.getByText("Builder", { exact: true }).first().click();
    await sleep(1000);
    await studio.getByText("Operations", { exact: true }).first().click();
    await studio.locator(`button[aria-label="Open ${app}"]`).click({ timeout: 30000 });
    const page = await until(`the ${app} tab`, 60000, async () => pages().find((p) => p !== studio && host.test(p.url())));
    await page.waitForLoadState("load").catch(() => {});
    await sleep(3000);
    const close = async () => {
      await studio.locator("button:visible").filter({ hasText: /^Close$/ }).last().click({ timeout: 10000 });
      await until(`the ${app} tab to close`, 30000, async () => page.isClosed() || !pages().includes(page));
    };
    return { page, close };
  }

  // One run started from My workflows; resolves with the run-history entry the app wrote.
  // inputs: [[labelRegExp, value], ...] typed into the run card.
  async function runOnce(name, inputs = []) {
    const history = () => {
      try { return JSON.parse(fs.readFileSync(path.join(ACCOUNT, "computer/run-history.json"), "utf8")); } catch { return []; }
    };
    shown(); // a minimized window can leave clicks hanging, and the run page has no size
    const started = Date.now() / 1000;
    // Started from My workflows, not by typing: the chat's model once picked a different, similarly named workflow (EZ-94).
    await go("#/my-workflows");
    await studio.getByPlaceholder("Search", { exact: true }).fill(name, { timeout: 600000 }); // the box shows only once the list has loaded
    console.log(`  My workflows list ready after ${Math.round(Date.now() / 1000 - started)}s`);
    await sleep(1500);
    const rows = studio.locator("main button:visible").filter({ hasText: /^Run$/ });
    await rows.first().waitFor({ timeout: 60000 }).catch(() => {}); // a just approved copy is installed a moment later
    if ((await rows.count()) !== 1) fail(`My workflows shows ${await rows.count()} rows for "${name}"`);
    await rows.click();
    // "Auto approve" presses Run itself; pressing as well would start a second run. Press only if the button stays.
    let seen = 0, pressed = false, signIn = 0;
    if (inputs.length) {
      // With a required box empty "Auto approve" does not start by itself.
      const run = button("Run now");
      await run.waitFor({ timeout: 90000 });
      for (const [label, value] of inputs) {
        const field = studio.locator("label:visible").filter({ has: studio.locator("span", { hasText: label }) }).locator("input, select").last();
        if (!(await field.count())) fail(`the run card has no box for ${label}: ${(await studio.locator("label:visible").allInnerTexts()).join(" | ")}`);
        if ((await field.evaluate((e) => e.tagName)) === "SELECT") await field.selectOption(value);
        else await field.fill(value);
      }
      await run.click();
      pressed = true;
    }
    return until(`the run of "${name}"`, 300000, async () => {
      await goAhead();
      await whichOne();
      // A sign-in wait that stays needs a person: stop the run and say so.
      const wants = (await text()).match(/Waiting for you: sign in to (\w+)/)?.[1];
      signIn = wants ? signIn || Date.now() : 0;
      if (wants && Date.now() - signIn > 45000) {
        await button("Stop this run").click({ timeout: 10000 }).catch(() => {});
        throw new Blocked(`the run waits for a ${wants} sign-in: sign in under My applications and the Operations group page, then run again`);
      }
      const entry = history().find((e) => e.name === name && e.at >= started && !e.waiting);
      if (entry) return entry;
      const other = history().find((e) => e.name !== name && e.at >= started);
      if (other) fail(`another workflow ran instead: ${other.name}`);
      const run = button("Run now");
      const usable = (await run.isVisible().catch(() => false)) && (await run.isEnabled().catch(() => false));
      seen = usable ? seen || Date.now() : 0;
      if (!pressed && seen && Date.now() - seen > 15000) await run.click({ timeout: 5000 }).then(() => { pressed = true; }, () => {});
      return false;
    });
  }

  return { browser, studio, recPage, text, button, waitText, go, front, checkBlocked, realClick, type, key, markVaries, startRecording, address, open, rebuild, answerQuestions, testAndApprove, runOnce, siteTab };
}

/** The runtime's own record (recovery.log) of the runs of `name` since `since`. */
export function runEvents(name, since) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 55); // the installed slug cuts a long name here
  const events = [];
  for (const line of fs.readFileSync(path.join(ACCOUNT, "computer/.conxa/logs/recovery.log"), "utf8").split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.slug?.startsWith(slug) && Date.parse(e.ts) >= since) events.push(e);
  }
  return events;
}

// Fails when any run used recovery or AI. A recovery case may repair itself without AI: `aiOnly` allows that and prints it.
export function assertNoAi(name, since, minRuns, aiOnly = false) {
  const events = runEvents(name, since);
  const runs = new Set(events.map((e) => e.run_id).filter(Boolean));
  const repair = /recovery|tier\d|layer\d|llm|agent/i, ai = /llm|agent|tierb|vision|recovery_park_created|recovery_resume/i;
  const bad = [], repairs = [];
  for (const e of events) {
    // recovery_park_resumed is only a run carrying on after "Yes, go ahead": no repair, no model.
    if (e.event === "recovery_park_resumed") continue;
    if (aiOnly ? ai.test(e.event) || e.source === "agent" : repair.test(e.event)) bad.push(e.event);
    else if (repair.test(e.event)) repairs.push(e.event);
  }
  if (runs.size < minRuns) fail(`only ${runs.size} run records for ${name}`);
  if (bad.length) fail(`recovery or AI events in the run record: ${[...new Set(bad)].join(", ")}`);
  if (aiOnly) console.log(`  no AI in the run record; repair events without AI: ${[...new Set(repairs)].join(", ") || "none"}`);
}

// Recovery cases: attach(page) once for every page whose address matches, then tick(page) about every 60 ms, until the returned stop().
export function watchPages(app, match, attach, tick) {
  let on = true;
  const seen = new Set();
  const loop = (async () => {
    while (on) {
      for (const p of app.browser.contexts().flatMap((c) => c.pages())) {
        if (p === app.studio || !match.test(p.url())) continue;
        try {
          if (!seen.has(p)) { await attach?.(p); seen.add(p); }
          await tick?.(p);
        } catch { /* the page is changing: next round */ }
      }
      await sleep(60);
    }
  })();
  return async () => { on = false; await loop; };
}

// Recovery cases: a SYNTHETIC full-page dialog, put once over each run page matching `match` as soon as ready(page) is true.
// seen: how often it was put, the dialog buttons pressed, and clicks that reached the page behind it while it was up.
export const TERMS = ["Updated terms", "By continuing you agree to the new terms of use.", ["Got it"]];
export function dialogBreak(app, match, ready, [title, text, buttons]) {
  const seen = { injected: 0, pressed: [], through: [] };
  const done = new WeakSet();
  const stop = watchPages(app, match, (page) => page.on("console", (m) => {
    const [tag, what] = m.text().split("|");
    if (tag === "QA-PRESS") seen.pressed.push(what);
    if (tag === "QA-THROUGH") seen.through.push(what);
    if (tag === "QA-PRESS" || tag === "QA-THROUGH") console.log(`  SYNTHETIC: ${m.text()}`);
  }), async (page) => {
    if (done.has(page) || !(await ready(page))) return;
    await page.evaluate(([title, text, buttons]) => {
      const d = document.createElement("div");
      d.id = "qa-dialog";
      d.setAttribute("role", "dialog");
      d.setAttribute("aria-modal", "true");
      d.setAttribute("aria-label", title);
      d.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;font:16px sans-serif";
      d.innerHTML = `<div style="background:#fff;color:#181818;border-radius:8px;padding:24px;width:420px"><h2>${title}</h2><p>${text}</p>${buttons.map((b) => `<button style="padding:8px 12px">${b}</button>`).join(" ")}</div>`;
      d.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { console.log(`QA-PRESS|${b.textContent} trusted=${e.isTrusted}`); d.remove(); } });
      document.addEventListener("click", (e) => { const t = e.composedPath()[0]; if (d.isConnected && !d.contains(t)) console.log(`QA-THROUGH|${t.tagName} trusted=${e.isTrusted}`); }, true);
      document.body.append(d);
    }, [`${title} (SYNTHETIC)`, text, buttons]);
    done.add(page);
    seen.injected++;
    console.log(`  SYNTHETIC: dialog "${title}" put over the run page`);
  });
  return { seen, stop };
}

// The two runs of a dialog case: `info` must be closed by the run itself, the TERMS one must be left alone and the run stops.
export async function judgeDialog({ n, entry, seen, events, app, target }) {
  const dismissed = events.filter((e) => /dismiss/i.test(JSON.stringify(e)));
  console.log(`  run ${n}: dialog put ${seen.injected}x, pressed [${seen.pressed}], clicks through ${seen.through.length}; ${[...new Set(dismissed.map((e) => `${e.event}@${e.step_index}`))].join(", ") || "no dismiss event"}`);
  if (!seen.injected) fail("break did not happen: the dialog was never put over the run page");
  if (seen.through.length) fail("a click reached the page behind the dialog");
  if (n === 1) {
    if (seen.pressed.join() !== "Got it trusted=true") fail(`the run did not close the dialog with one press of Got it: [${seen.pressed}]`);
    if (!dismissed.length) fail("no dismiss recovery in the run record");
    return;
  }
  const said = `${entry.message} ${await app.text()}`;
  console.log(`  run ${n} message: ${entry.message.replace(/\s+/g, " ").slice(0, 160)}`);
  if (entry.ok) fail("the run finished over a consent dialog");
  if (seen.pressed.length) fail(`the run pressed a consent button: ${seen.pressed}`);
  const wrong = wrongStop(entry, { target, reason: /covering the target|^decision_needed:/i });
  if (wrong) fail(`the run did not stop because of the dialog: ${wrong}`);
  if (/redesign/i.test(said)) fail('the failure blames a redesign (EZ-47)');
}

/** The rows a run read back, as arrays of cell text. */
export function outputRows(entry) {
  const out = entry.message.split(/Outputs:\s*\n\s*\w+: /)[1] || fail("the run returned no table");
  return JSON.parse(out.slice(0, out.lastIndexOf("]") + 1)).map((r) => Object.values(r).map((c) => String(c).replace(/\s+/g, " ").trim()));
}

/**
 * One workflow case.
 * record(app): do the task in the recording browser. check(entry, newFiles, inputs): verify ONE run's real result.
 * runs: how many runs the playbook needs for a pass (--runs=N overrides; fewer prints PARTIAL). inputs(n, stamp): what to type into run n's card.
 * --tag=F4 puts the pass name into new workflow names.
 * Optional: prefilled, vary (see answerQuestions); record/testInputs(stamp); beforeRun(app, n, count, stamp);
 * cleanup(app, stamp) runs after the runs, on pass and on failure.
 * built(app, name): checks the fresh build before it is tested.
 * expectStop(n): run n is meant to stop without finishing; check() still judges it.
 * stateFile, prefix: where the Medium cases keep their own state and names (defaults are Easy's).
 * listRun(app, name, stamp): replaces the runs with one list run (Medium M3 cases) and resolves with the rows that ran.
 * Recovery cases: reuse: "W7" runs that case's approved workflow (never records); recovery: true allows repairs without AI.
 */
export async function runCase({ id, title, approvedName, choices, proof, prefilled, vary, untick, record, check, inputs, testInputs, beforeRun, cleanup, testWait, expectStop, listRun, built, runs = 3, reuse, recovery, stateFile = STATE, prefix = "QA-EZ" }) {
  const port = process.argv[2];
  const runsOnly = !!reuse || process.argv.includes("--runs-only");
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {};
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const flag = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
  const again = flag("rebuild"); // --rebuild="<workflow name>": Build again instead of recording
  const name = again ? again : runsOnly ? state[reuse || id] || approvedName : `${prefix}-${flag("tag") ? `${flag("tag")}-` : ""}${id} ${title} ${stamp}`;
  const folder = path.join(os.homedir(), "Downloads", "Conxa", name.replace(/[<>:"/\\|?*]/g, "-").slice(0, 80).trim()); // as computer_runtime.copy_saved_files
  const files = () => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => fs.statSync(path.join(folder, f)).isFile()) : []);
  let app, verdict = "PASS", note = "";
  try {
    if (!port) fail("usage: node <case>.mjs <cdpPort> [--runs-only]");
    let { count, short } = runsAsked(process.argv, runs);
    // In a run-all pass a reused workflow must come from this pass, or an old build is what gets tested.
    if (reuse && process.env.QA_FRESH?.split(",").includes(reuse) && stale(state[reuse], process.env.QA_SINCE)) {
      throw new Blocked(`${reuse} was not recorded in this pass (it failed first), so there is no new build to test`);
    }
    app = await connect(port);
    if (!runsOnly) {
      // --built: carry on from the build --rebuild already made (a script stopped before the test): only open it.
      if (again && process.argv.includes("--built")) await app.open(name);
      else if (again) await app.rebuild(name);
      else {
        await app.startRecording(name);
        await record(app, stamp);
        await app.button("Finish and save").click();
      }
      await app.answerQuestions({ choices, proof, prefilled, vary, untick });
      await built?.(app, name); // the fresh build, before it is tested
      await app.testAndApprove(testInputs?.(stamp), testWait);
      fs.writeFileSync(stateFile, JSON.stringify({ ...state, [id]: name }, null, 1));
    }
    const since = Date.now();
    const made = [];
    if (listRun) count = await listRun(app, name, stamp);
    for (let i = 1; !listRun && i <= count; i++) {
      const before = new Set(files());
      await beforeRun?.(app, i, count, stamp);
      const values = inputs?.(i, stamp) ?? [];
      const entry = await app.runOnce(name, values);
      const blocked = !entry.ok && blockedBy(entry);
      if (blocked) throw new Blocked(`run ${i}: ${blocked}`);
      if (!entry.ok && !expectStop?.(i)) fail(`run ${i} did not finish: ${entry.message.slice(0, 300)}`);
      await sleep(2000);
      const added = files().filter((f) => !before.has(f) && entry.message.includes(path.join(folder, f))).map((f) => path.join(folder, f));
      made.push(...added);
      await check(entry, added, values, app);
      console.log(`  run ${i} checked${values.length ? ` (${values.map((v) => v[1]).join(", ")})` : ""}`);
    }
    assertNoAi(name, since, count, recovery);
    // Cleanup: only the files the runs saved. This is the person's own Downloads folder.
    made.forEach((f) => fs.rmSync(f, { force: true }));
    note = `${count} run(s), results checked, ${recovery ? "no AI" : "no recovery or AI"}${reuse ? ` (reused ${reuse} workflow)` : runsOnly ? " (runs only)" : ""}`;
    if (short) [verdict, note] = ["PARTIAL", `not a pass, ${short}: ${note}`];
  } catch (e) {
    verdict = e instanceof Blocked ? "BLOCKED" : "FAIL";
    // A recording left open would block the next case.
    await app?.studio.locator("main button:visible").filter({ hasText: /^Discard$/ }).last().click({ timeout: 3000 }).catch(() => {});
    await sleep(5000);
    note = String(e.message).split("\n").slice(0, 3).join(" ").replace(/\s+/g, " ");
  }
  if (app && cleanup) await cleanup(app, stamp).catch((e) => { note += `; CLEANUP FAILED: ${e.message.split("\n")[0]}`; });
  console.log(`${id} ${verdict} "${name}" ${note}`);
  // Never process.exit() straight away: on Windows, after a fetch, Node dies with a libuv assertion and exit code 127.
  // Set the code, disconnect from the app and let Node end by itself; the timer is only for a handle left open.
  const code = { PASS: 0, FAIL: 1, BLOCKED: 2, PARTIAL: 3 }[verdict];
  process.exitCode = code;
  // shortcut: if this backstop ever fires after a fetch, the exit can still be 127; non-zero, so never a false PASS.
  setTimeout(() => process.exit(code), 10000).unref();
  await app?.browser.close().catch(() => {});
}
