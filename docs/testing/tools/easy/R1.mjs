// not replayed yet since the 2026-12-19 hardening (lib.mjs); older replay notes below are about the earlier script.
// Replayed 2026-12-19 from start to finish: PASS (step 7 waited 6.4 s for the page).
// Easy R1 (recovery): the new-repository page is still checking the name when Create is due. Usage: node R1.mjs <cdpPort>
// SYNTHETIC break: GitHub's name check request is held (run page only) until 6 s after "Yes, go ahead".
// Reuses the approved W7 workflow (run W7.mjs first), records nothing, and makes ONE real repository per run that is not deleted.
import fs from "node:fs";
import { runCase, runEvents, watchPages, sleep, fail } from "./lib.mjs";

const HOLD_AFTER_YES_MS = 6000; // under the runtime's 10 s page wait
const get = async (url) => {
  for (let tries = 0; ; tries++) {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (qa-replay)" } });
    if (r.ok) return r.text();
    if (tries === 5) fail(`GET ${url} answered ${r.status}`);
    await sleep(3000);
  }
};

let stop, workflow, since, seen;

await runCase({
  id: "R1",
  reuse: "W7",
  recovery: true,
  title: "create repo while the name is checked",
  approvedName: "QA-EZ-F4-W7 create repo",
  runs: 1,
  inputs: (n, stamp) => [[/name/i, `QA-EZ-F4-R1-${stamp}-${n}`], [/description/i, `QA-EZ F4 pass repo ${stamp} R1 ${n}`]],
  async beforeRun(app, n, _count, stamp) {
    console.log(`  repository this run makes: QA-EZ-F4-R1-${stamp}-${n}`);
    workflow = JSON.parse(fs.readFileSync(new URL("./state.json", import.meta.url), "utf8")).W7;
    since = Date.now();
    seen = { held: [], released: [], creates: [], checkingAfterYes: 0, yesAt: 0 };
    const waiting = [];
    let read = 0;
    stop = watchPages(app, /github\.com/, async (page) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Network.enable");
      cdp.on("Network.requestWillBeSent", (e) => {
        if (e.request.method === "POST" && /github\.com\/repositories$/.test(e.request.url)) seen.creates.push(Date.now());
      });
      cdp.on("Fetch.requestPaused", (e) => {
        seen.held.push(Date.now());
        waiting.push({ cdp, id: e.requestId, at: Date.now() });
        console.log("  SYNTHETIC: name check held");
      });
      await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*github.com/repositories/check-*" }] });
    }, async (page) => {
      if (!seen.yesAt && Date.now() - read > 1000) { // the log is large: once a second is enough
        read = Date.now();
        seen.yesAt = Date.parse(runEvents(workflow, since).find((e) => e.event === "recovery_park_resumed")?.ts) || 0;
      }
      if (seen.yesAt && waiting.length && !seen.released.length && (await page.locator("body").innerText()).includes("Checking availability")) seen.checkingAfterYes = Date.now();
      for (const w of [...waiting]) {
        // The 45 s cap frees a run that never reaches its yes (the case then fails below).
        if (!(seen.yesAt && Date.now() - seen.yesAt >= HOLD_AFTER_YES_MS) && Date.now() - w.at < 45000) continue;
        waiting.splice(waiting.indexOf(w), 1);
        seen.released.push(Date.now());
        await w.cdp.send("Fetch.continueRequest", { requestId: w.id });
        console.log(`  SYNTHETIC: name check released after ${((Date.now() - w.at) / 1000).toFixed(1)} s`);
      }
    });
  },
  async check(entry, _added, typed) {
    const events = runEvents(workflow, since);
    const waits = events.filter((e) => e.event === "waited_for_page").map((e) => `step ${e.step_index}: ${e.waited_ms} ms`);
    console.log(`  waited_for_page: ${waits.join(", ") || "none"}; create requests: ${seen.creates.length}`);
    // Did the break happen: the page was still checking after the yes, so the Create step met it.
    if (!seen.held.length || !seen.checkingAfterYes) fail("break did not happen: the name check was not still running after the yes");
    if (seen.creates.length !== 1) fail(`Create was sent ${seen.creates.length} times`);
    if (seen.creates[0] < seen.released[0]) fail("the repository was created before the held name check was answered");
    const name = typed[0][1], description = typed[1][1];
    const url = entry.message.match(/URL: (https:\/\/github\.com\/[\w.-]+\/[\w.-]+)/)?.[1] || fail(`the run has no repository address: ${entry.message.slice(0, 200)}`);
    if (!url.endsWith(`/${name}`)) fail(`the run ended on ${url}, not on ${name}`);
    console.log(`  repo (run): ${url}`);
    if (!(await get(url)).includes(description)) fail(`${url} does not show the description "${description}"`);
    const readme = await get(`${url.replace("github.com", "raw.githubusercontent.com")}/HEAD/README.md`);
    if (!readme.includes(name)) fail(`README of ${name} reads: ${readme.slice(0, 200)}`);
  },
  async cleanup() { await stop?.(); },
});
