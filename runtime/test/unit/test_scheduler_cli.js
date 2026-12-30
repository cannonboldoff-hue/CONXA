"use strict";

// scheduler_cli.js — pause/resume/run-now used to report success even with no daemon running,
// leaving a stale command file for whatever daemon starts next (possibly days later) to fire
// unexpectedly. This pins the fix: no live daemon lock -> refuse, exit 1, nothing left behind.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { run } = require("../../app/scheduler_cli");

function tmpDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "conxa-sched-cli-"));
}

async function withDataDir(dir, fn) {
  const prev = process.env.CONXA_DATA_DIR;
  process.env.CONXA_DATA_DIR = dir;
  try { return await fn(); } finally {
    if (prev === undefined) delete process.env.CONXA_DATA_DIR; else process.env.CONXA_DATA_DIR = prev;
  }
}

test("pause refuses (exit 1) and leaves no command file when no daemon is running", async () => {
  const dir = tmpDataDir();
  const code = await withDataDir(dir, () => run(["schedule", "pause"]));
  assert.strictEqual(code, 1);
  const commandsDir = path.join(dir, "scheduler", "commands");
  const left = fs.existsSync(commandsDir) ? fs.readdirSync(commandsDir) : [];
  assert.deepStrictEqual(left, []);
});

test("resume refuses (exit 1) with no daemon running", async () => {
  const dir = tmpDataDir();
  const code = await withDataDir(dir, () => run(["schedule", "resume"]));
  assert.strictEqual(code, 1);
});

test("run-now refuses (exit 1) with no daemon running, even for a real schedule id", async () => {
  const dir = tmpDataDir();
  const { createStore } = require("../../app/schedule/scheduler_store");
  const store = createStore({ dataDir: dir, getSessionKeyFn: async () => require("crypto").randomBytes(32).toString("hex"), log: () => {} });
  const rec = await store.create({ slug: "s", cron: "0 6 * * *" });

  const code = await withDataDir(dir, () => run(["schedule", "run-now", rec.id]));
  assert.strictEqual(code, 1);
  const commandsDir = path.join(dir, "scheduler", "commands");
  const left = fs.existsSync(commandsDir) ? fs.readdirSync(commandsDir) : [];
  assert.deepStrictEqual(left, []);
});

test("pause succeeds and writes a command file when a live daemon lock is present", async () => {
  const dir = tmpDataDir();
  const schedDir = path.join(dir, "scheduler");
  fs.mkdirSync(schedDir, { recursive: true });
  fs.writeFileSync(path.join(schedDir, "daemon.lock"), JSON.stringify({ pid: process.pid, heartbeat_at: new Date().toISOString() }));

  const code = await withDataDir(dir, () => run(["schedule", "pause"]));
  assert.strictEqual(code, 0);
  const commandsDir = path.join(schedDir, "commands");
  const left = fs.readdirSync(commandsDir);
  assert.strictEqual(left.length, 1);
  const cmd = JSON.parse(fs.readFileSync(path.join(commandsDir, left[0]), "utf8"));
  assert.strictEqual(cmd.type, "pause");
});

// Start at sign-in: the startup entry carries this account's folders, or it would open the default ones.
test("autostart carries this account's folders into the startup entry", () => {
  const { autostartEnv, _launchAgentPlist, windowsStartupCommand } = require("../../app/scheduler_cli");
  const env = autostartEnv({ CONXA_DIR: "C:/a b/.conxa", CONXA_DATA_DIR: "C:/it's/data", PATH: "x" });
  assert.deepStrictEqual(env, { CONXA_DIR: "C:/a b/.conxa", CONXA_DATA_DIR: "C:/it's/data" });
  assert.deepStrictEqual(autostartEnv({ CONXA_DATA_DIR: "C:/d" }), {}, "no account folder, nothing to carry");
  assert.match(windowsStartupCommand("C:/x/conxa.exe", env), /\$env:CONXA_DATA_DIR='C:\/it''s\/data'; Start-Process/);
  const plist = _launchAgentPlist("/x/conxa", env);
  assert.match(plist, /<key>CONXA_DIR<\/key><string>C:\/a b\/\.conxa<\/string>/);
  assert.doesNotMatch(_launchAgentPlist("/x/conxa", {}), /EnvironmentVariables/);
});

// MD-17: all accounts shared one entry, so a second account took over the first one's. Temporary folders only.
async function inTempHome(platform, fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-autostart-"));
  const keys = ["APPDATA", "HOME", "USERPROFILE", "CONXA_DIR"];
  const before = keys.map((k) => [k, process.env[k]]);
  const real = Object.getOwnPropertyDescriptor(process, "platform");
  const { pkg } = process;
  Object.assign(process.env, { APPDATA: tmp, HOME: tmp, USERPROFILE: tmp });
  Object.defineProperty(process, "platform", { ...real, value: platform });
  process.pkg = {};
  try { await fn(tmp); } finally {
    process.pkg = pkg;
    Object.defineProperty(process, "platform", real);
    for (const [k, v] of before) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

for (const platform of ["win32", "darwin"]) {
  // The Windows half writes a real shortcut (into the temporary folder), which only Windows can do.
  test(`each account keeps its own start-at-login entry (${platform})`, { skip: platform === "win32" && process.platform !== "win32" }, async () => {
    const cli = require("../../app/scheduler_cli");
    const at = (dir) => (platform === "win32" ? cli.STARTUP_LNK(dir) : cli.LAUNCH_AGENT(dir));
    await inTempHome(platform, async (tmp) => {
      const [a, b, c] = ["a's", "b", "c"].map((n) => path.join(tmp, n, ".conxa"));
      const autostart = async (dir, mode) => { process.env.CONXA_DIR = dir; assert.strictEqual(await cli._cmdAutostart(mode), 0); };
      // The entry an earlier version wrote for account a: the shared name, a's folder inside.
      await autostart(a, "on");
      fs.renameSync(at(a), at(""));
      await autostart(b, "on");
      assert.ok(fs.existsSync(at("")), "another account's old entry is left alone");
      await autostart(a, "on");
      assert.ok(fs.existsSync(at(a)) && fs.existsSync(at(b)), "both accounts start at login");
      assert.ok(!fs.existsSync(at("")), "its own old entry is replaced, not doubled");
      // Sign-out removes this account's entry, old name included, and nobody else's.
      await autostart(c, "on");
      fs.renameSync(at(c), at(""));
      await autostart(c, "off");
      assert.ok(!fs.existsSync(at("")));
      await autostart(a, "off");
      assert.ok(!fs.existsSync(at(a)) && fs.existsSync(at(b)));
    });
  });
}
