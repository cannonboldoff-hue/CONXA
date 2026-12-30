// Two sign-in buckets per computer and workspace (session_bucket.js): "chat" for every normal run, "builder" for a
// Build Studio test. One file per bucket holds every app's cookies, so a sign-in made once serves every app.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

let pass = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { console.log(`  ✓ ${name}`); pass++; })
    .catch((e) => { console.log(`  ✗ ${name}: ${e.message}`); process.exitCode = 1; });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-session-buckets-"));
process.env.CONXA_DATA_DIR = tmp;
process.env.CONXA_DIR = tmp;

const buckets = require("../../app/sign_in/session_bucket");
const browser = require("../../app/browser");
const SESSIONS = path.join(tmp, "cache", "sessions");
const cookie = (name, value) => ({ name, value, domain: "example.test", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" });
const put = (file, state, ageSec = 0) => {
  fs.mkdirSync(SESSIONS, { recursive: true });
  const full = path.join(SESSIONS, file);
  fs.writeFileSync(full, JSON.stringify(state));
  const t = new Date(Date.now() - ageSec * 1000); fs.utimesSync(full, t, t);
};

(async () => {
  console.log("session buckets:");

  await check("an app's key points at its bucket's file, and anything else is its own file", () => {
    assert.strictEqual(buckets.appKey("ws", "gst", "builder"), "ws__builder__gst");
    assert.strictEqual(buckets.appKey("ws", "gst"), "ws__chat__gst");
    assert.strictEqual(buckets.appKey("ws", "gst", "nonsense"), "ws__chat__gst");
    assert.strictEqual(buckets.fileKeyOf("ws__builder__gst"), "ws__builder");
    assert.strictEqual(buckets.fileKeyOf("ws__chat"), "ws__chat");
    assert.strictEqual(buckets.fileKeyOf("ws"), "ws");
    assert.strictEqual(buckets.fileKeyOf("ws__gst"), "ws__gst");
  });

  await check("every app of a bucket reads the same file; the two buckets never mix", async () => {
    put("w1__chat_raw_state.json", { cookies: [cookie("c", "chat")], origins: [] });
    put("w1__builder_raw_state.json", { cookies: [cookie("c", "builder")], origins: [] });
    const a = await browser._loadSessionForKey("w1__chat__a", null);
    const b = await browser._loadSessionForKey("w1__chat__b", null);
    const t = await browser._loadSessionForKey("w1__builder__a", null);
    assert.strictEqual(a.sessionPath, b.sessionPath);
    assert.strictEqual(a.stored.cookies[0].value, "chat");
    assert.strictEqual(t.stored.cookies[0].value, "builder");
  });

  await check("old per-app files move into the chat bucket (newest wins), never into the builder bucket", async () => {
    put("w2__gst_raw_state.json", { cookies: [cookie("sso", "stale")], origins: [] }, 3600);
    put("w2__tds_raw_state.json", { cookies: [cookie("sso", "fresh"), cookie("tds", "1")], origins: [] });
    const builder = await browser._loadSessionForKey("w2__builder__gst", null);
    assert.strictEqual(builder.stored, null, "Build Studio stages its own; nothing is borrowed from the old files");
    assert.ok(fs.existsSync(path.join(SESSIONS, "w2__gst_raw_state.json")), "the builder load moved nothing");
    const chat = await browser._loadSessionForKey("w2__chat__gst", null);
    assert.deepStrictEqual(chat.stored.cookies.map((c) => `${c.name}=${c.value}`).sort(), ["sso=fresh", "tds=1"]);
    assert.deepStrictEqual(fs.readdirSync(SESSIONS).filter((f) => f.startsWith("w2__")), ["w2__chat_raw_state.json"]);
  });

  await check("a watched run and a scheduled run are both asked only for the apps the workflow visits; no list means the whole group", async () => {
    const A = { id: "app_a", name: "AppA", login_url: "https://a.example.test/login" };
    const B = { id: "app_b", name: "AppB", login_url: "https://b.example.test/login" };
    const group = { id: "g", name: "G", apps: [A, B] };
    const names = (r) => (r.expiredApps || (r.apps || []).map((x) => x.name)).slice().sort();
    const attended = await browser.getGroupAuthContext("w3", group, null, { headless: true, visitedAppIds: ["app_a"] });
    assert.deepStrictEqual(names(attended), ["AppA"]);
    const scheduled = await browser.getGroupAuthContext("w4", group, null, { headless: true, noPrompt: true, visitedAppIds: ["app_a"] });
    assert.deepStrictEqual(names(scheduled), ["AppA"]);
    const unlisted = await browser.getGroupAuthContext("w5", group, null, { headless: true, noPrompt: true });
    assert.deepStrictEqual(names(unlisted), ["AppA", "AppB"]);
  });

  await check("Sign in on My applications reaches an app the workflow does not visit", async () => {
    const B = { id: "app_b", name: "AppB", login_url: "https://b.example.test/login" };
    const forced = await browser.getGroupAuthContext("w6", { id: "g", name: "G", apps: [B] }, null,
      { headless: true, noPrompt: true, authOnly: true, force: true, visitedAppIds: ["app_a"] });
    assert.deepStrictEqual(forced.expiredApps, ["AppB"]);
  });

  console.log(`\n${pass} passed`);
  process.exit(process.exitCode || 0); // the attended check may leave a browser or timer behind
})();
