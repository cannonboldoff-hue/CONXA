"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-signin-"));
process.env.CONXA_DATA_DIR = dataDir;

const agentSignin = require("../../app/agent_signin");
const { syncSkillPacks } = require("../../app/sync");

const WS = "org_acme";

// A stand-in cloud: the delta demands a sign-in until the code is confirmed.
function cloud() {
  const state = { approved: false, polls: 0, auth: [], installHeader: null };
  const server = http.createServer((req, res) => {
    const reply = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url.startsWith("/api/v1/skill-packs/")) {
      state.auth.push(req.headers.authorization);
      state.installHeader = req.headers["x-conxa-install"];
      if (req.headers.authorization === "Bearer cxa_person") return reply(200, { skills: [] });
      return reply(200, { skills: [], sign_in_required: true });
    }
    if (req.url === "/api/v1/agent-auth/start") {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => { state.startSlug = JSON.parse(raw || "{}").slug; });
      return reply(200, {
        device_code: "dc", user_code: "ABCD-EFGH", verify_url: "https://conxa.test/connect?code=ABCD-EFGH",
        expires_in: 60, interval: 0.001,
      });
    }
    if (req.url === "/api/v1/agent-auth/token") {
      state.polls += 1;
      return reply(200, state.approved ? { status: "approved", token: "cxa_person" } : { status: "pending" });
    }
    return reply(404, {});
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state })));
}

function installedPack(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-packs-"));
  fs.mkdirSync(path.join(dir, WS), { recursive: true });
  fs.writeFileSync(path.join(dir, WS, "pack.json"), JSON.stringify({
    sync_endpoint: `http://127.0.0.1:${port}/api/v1/skill-packs/${WS}/delta`,
    sync_token: "installer", skills: ["old-skill"],
  }));
  return dir;
}

const readPack = (dir) => JSON.parse(fs.readFileSync(path.join(dir, WS, "pack.json"), "utf8"));

test("sign-in: a demanded sign-in hides the workflows and is explained, then the person's key is used", async () => {
  agentSignin._reset();
  agentSignin.clearToken(WS);
  const { server, state } = await cloud();
  try {
    const dir = installedPack(server.address().port);
    await syncSkillPacks(dir, { log: () => {}, artifacts: false });

    assert.deepStrictEqual(readPack(dir).skills, [], "the empty list hides what was listed before");
    assert.strictEqual(readPack(dir).last_synced, undefined);
    assert.deepStrictEqual(agentSignin.needed(), [WS]);
    assert.ok(state.installHeader, "each machine identifies itself for rate limiting");
    assert.strictEqual(state.polls, 0, "a plain sync never starts a sign-in by itself");

    const message = await agentSignin.notice(null);
    assert.match(message, /ABCD-EFGH/);
    assert.match(message, /https:\/\/conxa\.test\/connect/);

    state.approved = true;
    const entry = await agentSignin.begin(WS);
    assert.strictEqual(await entry.done, true);
    assert.strictEqual(agentSignin.readToken(WS), "cxa_person");
    assert.deepStrictEqual(agentSignin.needed(), []);

    await syncSkillPacks(dir, { log: () => {}, artifacts: false });
    assert.strictEqual(state.auth.at(-1), "Bearer cxa_person");
    assert.strictEqual(await agentSignin.notice(null), null);
  } finally {
    server.close();
    agentSignin.clearToken(WS);
  }
});

test("sign-in: asks the cloud with the sync URL's slug, not the local folder name", async () => {
  agentSignin._reset();
  const { server, state } = await cloud();
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-packs-"));
    const packPath = path.join(dir, "openloop", "pack.json");
    fs.mkdirSync(path.dirname(packPath), { recursive: true });
    fs.writeFileSync(packPath, JSON.stringify({
      sync_endpoint: `http://127.0.0.1:${server.address().port}/api/v1/workflows/v2/org_abc/skill-packs/delta`,
      sync_token: "installer", skills: [],
    }));
    agentSignin.noteSyncAnswer("openloop", packPath, true);
    state.approved = true;
    const entry = await agentSignin.begin("openloop");
    assert.ok(entry, "the cloud refused the start");
    assert.strictEqual(await entry.done, true);
    assert.strictEqual(state.startSlug, "org_abc");
  } finally {
    server.close();
    agentSignin.clearToken("openloop");
    agentSignin._reset();
  }
});

test("sign-in: nothing to say when the company does not ask for it", async () => {
  agentSignin._reset();
  assert.strictEqual(await agentSignin.notice(null), null);
  assert.strictEqual(await agentSignin.begin(WS), null);
});
