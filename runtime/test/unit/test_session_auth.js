// One Chromium per execution session (P0 unified auth): pre-flight probes and sign-in tabs live
// INSIDE the session's own context, so the browser a login lands in is the browser the workflow runs
// in. Real headless Chromium against two local fake apps on different hostnames (localhost vs
// 127.0.0.1) — `chromium.launch` is counted, so "exactly one instance" is asserted, not assumed.
// The human is simulated by navigating a login tab to the app's /auth endpoint (sets the session
// cookie, redirects to /home).
"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

let pass = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); pass++; }
  catch (e) { console.log(`  ✗ ${name}: ${e.message}`); process.exitCode = 1; }
}

// browser.js / browser_session.js read env at module load.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-session-auth-"));
process.env.CONXA_DATA_DIR = tmp;
process.env.CONXA_DIR = tmp;
process.env.CONXA_MAX_CONCURRENT_RUNS = "2";
process.env.CONXA_LOGIN_POLL_MS = "100";
process.env.CONXA_LOGIN_SETTLE_MS = "50";
process.env.CONXA_LOGIN_CLOSE_GRACE_MS = "300";

const { chromium } = require("playwright");
const realLaunch = chromium.launch.bind(chromium);
let launched = [];
// The runtime asks for a HEADED session (a human signs in); CI has no display, so run it headless.
chromium.launch = async (opts) => { const b = await realLaunch({ ...opts, headless: true }); launched.push(b); return b; };

const browser = require("../../app/browser");
const registry = require("../../app/sign_in/browser_session");
const { getCachedBrowser, releaseCachedBrowser, awaitAuthPending, describeAuthWait } = browser;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await sleep(50); }
  throw new Error(`timed out waiting for ${what}`);
}

function startApp() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const authed = /(?:^|;\s*)sid=1/.test(req.headers.cookie || "");
      if (req.url.startsWith("/auth")) { res.writeHead(302, { "Set-Cookie": "sid=1; Path=/", Location: "/home" }); return res.end(); }
      if (req.url.startsWith("/home")) {
        if (authed) { res.writeHead(200, { "content-type": "text/html" }); return res.end("<body>home</body>"); }
        res.writeHead(302, { Location: "/login" }); return res.end();
      }
      // The judge (browser/signed_in.js::_snapshotLoginEntry) re-asks the login page in the background and expects a
      // signed-in visitor to be bounced off it, exactly like a real login page — a plain-password
      // app's own success_url and login_url are often the same host, so this is what tells the judge
      // apart "still logging in" from "already done" when it re-requests login_url.
      if (req.url.startsWith("/login") && authed) { res.writeHead(302, { Location: "/home" }); return res.end(); }
      res.writeHead(200, { "content-type": "text/html" }); res.end("<body>login</body>");
    });
    srv.listen(0, () => resolve({ srv, port: srv.address().port }));
  });
}

let A, B, A_ORIGIN, B_ORIGIN;
const SESSIONS = () => path.join(tmp, "cache", "sessions");

// A fresh workspace per case: own pack.json (group with apps a + b), own session files.
function workspace(id) {
  const ws = `ws_${id}`;
  const pack = {
    groups: [{
      id: "g1", name: "Sales",
      apps: [
        { id: "a", name: "AppA", login_url: `${A_ORIGIN}/login`, success_url: `${A_ORIGIN}/home` },
        { id: "b", name: "AppB", login_url: `${B_ORIGIN}/login`, success_url: `${B_ORIGIN}/home` },
      ],
    }],
  };
  fs.mkdirSync(path.join(tmp, "skill-packs", ws), { recursive: true });
  fs.writeFileSync(path.join(tmp, "skill-packs", ws, "pack.json"), JSON.stringify(pack));
  return ws;
}
// A previously-captured, still-valid session for one app, with a fresh validation stamp (so
// pre-flight trusts it without probing — the "existing valid session" case).
// The chat bucket is ONE file for every app, so adding an app rewrites it and every app's stamp is renewed with it.
const stored = new Map();
const bucketFile = (ws) => path.join(SESSIONS(), `${ws}__chat_raw_state.json`);
function storeValidSession(ws, appId, domain) {
  fs.mkdirSync(SESSIONS(), { recursive: true });
  const file = bucketFile(ws);
  const apps = stored.get(ws) || new Set();
  apps.add(appId); stored.set(ws, apps);
  const prior = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { cookies: [], origins: [] };
  prior.cookies.push({ name: "sid", value: "1", domain, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" });
  fs.writeFileSync(file, JSON.stringify(prior));
  for (const id of apps) browser._writeValidationCache(`${ws}__chat__${id}`, file);
}
const opts = (ws, extra = {}) => ({ headless: false, groupId: "g1", runId: `run_${ws}`, ...extra });
const loginTabs = (ctx, origin) => ctx.pages().filter((p) => !p.isClosed() && p.url().startsWith(`${origin}/login`));
const readBucket = (ws) => JSON.parse(fs.readFileSync(bucketFile(ws), "utf8"));

async function reset() {
  await registry.closeAll();
  for (const b of launched) await b.close().catch(() => {});
  launched = [];
}

async function run() {
  A = await startApp(); B = await startApp();
  A_ORIGIN = `http://localhost:${A.port}`;
  B_ORIGIN = `http://127.0.0.1:${B.port}`;

  console.log("session auth pre-flight:");

  await check("every required app already signed in -> ONE Chromium, no login tab, run context is signed in to both", async () => {
    await reset();
    const ws = workspace("all_valid");
    storeValidSession(ws, "a", "localhost");
    storeValidSession(ws, "b", "127.0.0.1");
    const r = await getCachedBrowser(ws, null, opts(ws));
    assert.ok(!r.authPending, "nothing to sign in to");
    assert.strictEqual(launched.length, 1);
    const page = r.page || await r.context.newPage();
    await page.goto(`${A_ORIGIN}/home`); assert.strictEqual(await page.textContent("body"), "home");
    await page.goto(`${B_ORIGIN}/home`); assert.strictEqual(await page.textContent("body"), "home");
    releaseCachedBrowser(r.leaseKey);
  });

  await check("a cookieless saved session stamped valid is still live-checked, and a sign-in is asked for", async () => {
    await reset();
    const ws = workspace("cookieless");
    // What Execute saved before AUTH-21: no cookies, only its own UI's localStorage — yet stamped valid.
    // The bucket then holds no cookie at all, so no stamp can skip the live check for either app.
    const file = bucketFile(ws);
    fs.writeFileSync(file, JSON.stringify({ cookies: [], origins: [{ origin: "http://localhost:5175", localStorage: [{ name: "x", value: "1" }] }] }));
    for (const id of ["a", "b"]) browser._writeValidationCache(`${ws}__chat__${id}`, file);
    const r = await getCachedBrowser(ws, null, opts(ws));
    assert.strictEqual(r.authPending, true, "an empty saved session must not pass as signed in");
    assert.deepStrictEqual(r.apps.map((x) => x.id).sort(), ["a", "b"]);
    await reset();
  });

  // "Confirmed by you" comes with the pack (the author's word). It may only stand for a sign-in THIS bucket holds.
  const confirmB = (ws) => {
    const file = path.join(tmp, "skill-packs", ws, "pack.json");
    const pack = JSON.parse(fs.readFileSync(file, "utf8"));
    pack.groups[0].apps[1].person_confirmed = true;
    fs.writeFileSync(file, JSON.stringify(pack));
  };

  await check("a confirmed app with no cookie of its own in this bucket is still asked for", async () => {
    await reset();
    const ws = workspace("confirmed_elsewhere");
    confirmB(ws);
    storeValidSession(ws, "a", "localhost");
    const r = await getCachedBrowser(ws, null, opts(ws));
    assert.strictEqual(r.authPending, true, "another app's cookies are no sign-in to AppB");
    assert.deepStrictEqual(r.apps.map((x) => x.id), ["b"]);
    await reset();
  });

  await check("a confirmed app whose site has cookies in this bucket is taken at the person's word", async () => {
    await reset();
    const ws = workspace("confirmed_here");
    confirmB(ws);
    storeValidSession(ws, "a", "localhost");
    const file = bucketFile(ws); // AppB's own cookie, one the generic check cannot read anything from
    const held = JSON.parse(fs.readFileSync(file, "utf8"));
    held.cookies.push({ name: "other", value: "1", domain: "127.0.0.1", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" });
    fs.writeFileSync(file, JSON.stringify(held));
    const r = await getCachedBrowser(ws, null, opts(ws));
    assert.ok(!r.authPending, "the person's word stands");
    releaseCachedBrowser(r.leaseKey);
  });

  await check("one app valid, one expired -> the valid one is untouched, exactly one login tab opens, all in ONE Chromium", async () => {
    await reset();
    const ws = workspace("partial");
    storeValidSession(ws, "a", "localhost");
    const r1 = await getCachedBrowser(ws, null, opts(ws));
    assert.strictEqual(r1.authPending, true);
    assert.deepStrictEqual(r1.apps.map((x) => x.id), ["b"], "only the missing app is asked for");
    assert.match(r1.message, /AppB/);
    assert.doesNotMatch(r1.message, /AppA/);
    assert.strictEqual(launched.length, 1, "probe + login must share one instance");
    const ctx = launched[0].contexts()[0];
    await waitFor(() => loginTabs(ctx, B_ORIGIN).length === 1, "AppB's login tab");
    assert.strictEqual(loginTabs(ctx, A_ORIGIN).length, 0, "AppA is valid — no tab for it");

    await loginTabs(ctx, B_ORIGIN)[0].goto(`${B_ORIGIN}/auth`); // the human signs in
    const waited = await awaitAuthPending(r1, { timeoutMs: 15000 });
    assert.deepStrictEqual(waited.map((w) => w.outcome), ["captured"]);
    await waitFor(() => ctx.pages().every((p) => !p.url().startsWith(`${B_ORIGIN}/`)) || ctx.pages().length === 0, "login tab auto-closed");

    // Same call again: the SAME warm, already-authenticated browser — no relaunch, no re-login.
    const r2 = await getCachedBrowser(ws, null, opts(ws));
    assert.ok(!r2.authPending);
    assert.strictEqual(launched.length, 1, "the run must reuse the instance the login happened in");
    assert.strictEqual(r2.browser, launched[0]);
    const page = r2.page || await r2.context.newPage();
    await page.goto(`${B_ORIGIN}/home`); assert.strictEqual(await page.textContent("body"), "home");
    await page.goto(`${A_ORIGIN}/home`); assert.strictEqual(await page.textContent("body"), "home", "the untouched app is still signed in");

    // What was saved for next time: the one chat bucket, holding AppB's new sign-in and keeping AppA's.
    const saved = readBucket(ws);
    assert.ok(saved.cookies.some((c) => c.name === "sid" && c.domain === "127.0.0.1"));
    assert.ok(saved.cookies.some((c) => c.domain === "localhost"), "AppA's sign-in stays in the same bucket");
    releaseCachedBrowser(r2.leaseKey);
  });

  await check("cold start (nothing stored) -> one login tab per app in the same Chromium; each closes on its own success", async () => {
    await reset();
    const ws = workspace("cold");
    const r1 = await getCachedBrowser(ws, null, opts(ws));
    assert.strictEqual(r1.authPending, true);
    assert.deepStrictEqual(r1.apps.map((x) => x.id).sort(), ["a", "b"]);
    assert.match(r1.message, /AppA/); assert.match(r1.message, /AppB/);
    assert.strictEqual(launched.length, 1);
    const ctx = launched[0].contexts()[0];
    await waitFor(() => loginTabs(ctx, A_ORIGIN).length === 1 && loginTabs(ctx, B_ORIGIN).length === 1, "both login tabs");

    await loginTabs(ctx, A_ORIGIN)[0].goto(`${A_ORIGIN}/auth`);
    await waitFor(() => loginTabs(ctx, A_ORIGIN).length === 0 && !ctx.pages().some((p) => p.url().startsWith(`${A_ORIGIN}/home`)), "AppA's tab to close");
    assert.strictEqual(loginTabs(ctx, B_ORIGIN).length, 1, "AppB is still waiting — its tab must stay");

    await loginTabs(ctx, B_ORIGIN)[0].goto(`${B_ORIGIN}/auth`);
    const waited = await awaitAuthPending(r1, { timeoutMs: 15000 });
    assert.deepStrictEqual(waited.map((w) => w.outcome), ["captured", "captured"]);

    // AUTH-7: an ordinary, ladder-decided capture (not the human override) must record WHICH
    // rung decided it — never "human_override", which only fires from the file-drop signal.
    const decisionLines = fs.readFileSync(path.join(tmp, "logs", "login_signals.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const decisionsForThisWorkspace = decisionLines.filter((d) => d.key.startsWith(`${ws}__`));
    assert.strictEqual(decisionsForThisWorkspace.length, 2, "one decision line per app");
    for (const d of decisionsForThisWorkspace) {
      assert.ok(["judge_yes", "lookouts_agreed"].includes(d.decision), `expected a real ladder reason, got ${d.decision}`);
    }

    const r2 = await getCachedBrowser(ws, null, opts(ws));
    assert.ok(!r2.authPending);
    assert.strictEqual(launched.length, 1);
    releaseCachedBrowser(r2.leaseKey);
  });

  await check("sign-in finished in a DIFFERENT tab than the login tab is still detected", async () => {
    await reset();
    const ws = workspace("othertab");
    storeValidSession(ws, "a", "localhost");
    const r1 = await getCachedBrowser(ws, null, opts(ws));
    const ctx = launched[0].contexts()[0];
    await waitFor(() => loginTabs(ctx, B_ORIGIN).length === 1, "AppB's login tab");
    const elsewhere = await ctx.newPage(); // e.g. the user opened the app in a new tab themselves
    await elsewhere.goto(`${B_ORIGIN}/auth`);
    const waited = await awaitAuthPending(r1, { timeoutMs: 15000 });
    assert.deepStrictEqual(waited.map((w) => w.outcome), ["captured"]);
    await waitFor(() => loginTabs(ctx, B_ORIGIN).length === 0, "the login tab to close");
  });

  await check("user closes the login tab (twice) -> stops waiting, names the app, session is dropped, retry starts clean", async () => {
    await reset();
    const ws = workspace("closedtab");
    storeValidSession(ws, "a", "localhost");
    const r1 = await getCachedBrowser(ws, null, opts(ws));
    const ctx = launched[0].contexts()[0];
    await waitFor(() => loginTabs(ctx, B_ORIGIN).length === 1, "first login tab");
    await loginTabs(ctx, B_ORIGIN)[0].close();
    await waitFor(() => loginTabs(ctx, B_ORIGIN).length === 1, "the one-shot reopened login tab"); // beginInteractiveAuth's single retry
    await loginTabs(ctx, B_ORIGIN)[0].close();
    const waited = await awaitAuthPending(r1, { timeoutMs: 15000 });
    assert.strictEqual(waited[0].outcome, "abandoned");
    assert.match(describeAuthWait(waited), /AppB/);
    assert.match(describeAuthWait(waited), /closed before sign-in finished/);
    await waitFor(() => registry.size() === 0, "the half-signed-in session to be dropped");

    const retry = await getCachedBrowser(ws, null, opts(ws)); // "allow the user to retry"
    assert.strictEqual(retry.authPending, true);
    assert.deepStrictEqual(retry.apps.map((x) => x.id), ["b"]);
    assert.ok(["opened", "reopened"].includes(retry.apps[0].reason), "a fresh login, not 'already open'");
  });

  await check("user closes Chromium itself -> the wait ends promptly instead of hanging", async () => {
    await reset();
    const ws = workspace("closedbrowser");
    storeValidSession(ws, "a", "localhost");
    const r1 = await getCachedBrowser(ws, null, opts(ws));
    const ctx = launched[0].contexts()[0];
    await waitFor(() => loginTabs(ctx, B_ORIGIN).length === 1, "login tab");
    await launched[0].close();
    const t0 = Date.now();
    const waited = await awaitAuthPending(r1, { timeoutMs: 15000 });
    assert.strictEqual(waited[0].outcome, "abandoned");
    assert.ok(Date.now() - t0 < 10000, "must not run out the 10-minute deadline");
    assert.strictEqual(registry.size(), 0);
  });

  await check("a stored session that has expired (server no longer accepts it) is re-asked, not trusted", async () => {
    await reset();
    const ws = workspace("expired");
    // A cookie the server rejects: file exists, no fresh TTL stamp -> must be probed, fail, and re-login.
    fs.mkdirSync(SESSIONS(), { recursive: true });
    fs.writeFileSync(bucketFile(ws), JSON.stringify({
      cookies: [{ name: "sid", value: "0", domain: "localhost", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }], origins: [],
    }));
    storeValidSession(ws, "b", "127.0.0.1"); // only AppB is stamped
    const r1 = await getCachedBrowser(ws, null, opts(ws));
    assert.strictEqual(r1.authPending, true);
    assert.deepStrictEqual(r1.apps.map((x) => x.id), ["a"]);
    assert.strictEqual(launched.length, 1);
  });

  console.log("\nsession cap:");

  await check("unattended run (noPrompt) with an app not signed in -> names it, opens NO login tab, keeps no session", async () => {
    await reset();
    const ws = workspace("noprompt");
    storeValidSession(ws, "a", "localhost"); // AppB has no session at all
    const r = await getCachedBrowser(ws, null, opts(ws, { headless: true, noPrompt: true }));
    assert.strictEqual(r.authPending, false, "nothing is left waiting for a person");
    assert.deepStrictEqual(r.expiredApps, ["AppB"]);
    assert.match(r.message, /AppB/);
    assert.doesNotMatch(r.message, /AppA/);
    assert.ok(!r.leaseKey, "no browser is handed out");
    assert.strictEqual(registry.size(), 0, "the session is closed, not parked");
    assert.ok(!browser._pendingAuth.has(`${ws}__chat__b`), "no sign-in window was ever opened for AppB");
    // The same run WITH a person there still opens the sign-in tab (interactive behaviour unchanged).
    const r2 = await getCachedBrowser(ws, null, opts(ws));
    assert.strictEqual(r2.authPending, true);
    assert.strictEqual(r2.expiredApps, undefined);
  });

  await check("old per-app sign-in files move into the chat bucket once, the NEWER one winning a shared cookie, and are removed", async () => {
    await reset();
    const ws = workspace("sso_newest");
    const sso = (value) => ({ cookies: [{ name: "sso", value, domain: "localhost", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }], origins: [] });
    const write = (appId, value, ageSec) => {
      fs.mkdirSync(SESSIONS(), { recursive: true });
      const file = path.join(SESSIONS(), `${ws}__${appId}_raw_state.json`);
      fs.writeFileSync(file, JSON.stringify(sso(value)));
      const t = new Date(Date.now() - ageSec * 1000); fs.utimesSync(file, t, t);
    };
    write("a", "stale", 3600); // first in group order, but written an hour ago
    write("b", "fresh", 0);
    const { stored: bucket } = await browser._loadSessionForKey(`${ws}__chat__a`, null);
    const cookie = bucket.cookies.find((c) => c.name === "sso");
    assert.strictEqual(cookie && cookie.value, "fresh");
    assert.deepStrictEqual(fs.readdirSync(SESSIONS()).filter((f) => f.startsWith(`${ws}__`)).sort(), [`${ws}__chat_raw_state.json`]);
  });

  await check("all browser sessions in use -> a clear refusal, and no extra Chromium is launched", async () => {
    await reset();
    const ws1 = workspace("cap1"), ws2 = workspace("cap2"), ws3 = workspace("cap3");
    for (const ws of [ws1, ws2, ws3]) { storeValidSession(ws, "a", "localhost"); storeValidSession(ws, "b", "127.0.0.1"); }
    const r1 = await getCachedBrowser(ws1, null, opts(ws1));
    const r2 = await getCachedBrowser(ws2, null, opts(ws2));
    const before = launched.length;
    const r3 = await getCachedBrowser(ws3, null, opts(ws3));
    assert.strictEqual(r3.refused, true);
    assert.match(r3.message, /all 2 browser sessions are currently in use/i);
    assert.strictEqual(launched.length, before);
    releaseCachedBrowser(r1.leaseKey); releaseCachedBrowser(r2.leaseKey);
  });

  await reset();
  A.srv.close(); B.srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed`);
  process.exit(process.exitCode || 0);
}

run();
