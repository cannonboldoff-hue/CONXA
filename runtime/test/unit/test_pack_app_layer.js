"use strict";
// The shipped app layer has each folder of parts joined back into its entry file (pack_app_layer.js): same modules, same
// exports, few files.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile, execFileSync, spawnSync } = require("child_process");
const { pack } = require("../../pack_app_layer");

const RUNTIME = path.join(__dirname, "..", "..");
const { files } = JSON.parse(fs.readFileSync(path.join(RUNTIME, "app-layer-files.json"), "utf8"));

function write(dir, sources) {
  for (const [name, source] of Object.entries(sources)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), source);
  }
  return dir;
}
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-pack-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// The shipped layer, written inside runtime/, so a packed file finds the host modules the source does.
function realLayer(t) {
  const dir = fs.mkdtempSync(path.join(RUNTIME, "test", ".packed-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const packed = pack(files);
  write(dir, Object.fromEntries(packed.map((f) => [f.name, f.source])));
  fs.writeFileSync(path.join(dir, "package.json"), "{}");
  return { dir, packed };
}
// Runs node until it ends (it does when its input ends; the time limit ends it otherwise). No network, no browser.
function start(t, args, input = "") {
  const home = temp(t);
  const env = { ...process.env, CONXA_DIR: path.join(home, "install"), CONXA_DATA_DIR: path.join(home, "data"),
    CONXA_API_URL: "http://127.0.0.1:1", CONXA_SKIP_SELF_UPDATE: "1", CONXA_DEV_RUNTIME_VERSION: "0.0.0-dev" };
  return new Promise((resolve) => {
    const child = execFile(process.execPath, args, { env, timeout: 30000 }, (e, stdout) =>
      resolve({ code: e ? e.code : 0, stdout, log: fs.readFileSync(path.join(home, "data", "logs", "runtime.log"), "utf8") }));
    child.stdin.on("error", () => {}); // it may end before it reads
    child.stdin.end(input);
  });
}
const listed = (sources) => Object.keys(sources).map((name) => ({ name, profile: "default" }));

test("the real app layer: every folder that has an entry file is gone, and the entries export what the source exports", (t) => {
  const { dir, packed } = realLayer(t);
  const names = packed.map((f) => f.name);
  for (const entry of ["run", "server", "handlers", "browser", "resolution", "page_scripts"]) {
    assert.ok(names.includes(`${entry}.js`));
    assert.deepStrictEqual(names.filter((n) => n.startsWith(`${entry}/`)), []);
  }
  for (const entry of ["run", "handlers", "browser", "resolution", "page_scripts"]) {
    const source = require(`../../app/${entry}`), joined = require(path.join(dir, entry));
    assert.deepStrictEqual(Object.keys(joined), Object.keys(source));
    if (entry === "page_scripts") {
      for (const k of Object.keys(source)) assert.strictEqual(String(joined[k]), String(source[k]).replace(/\r\n/g, "\n"), k);
    }
  }
  assert.deepStrictEqual(Object.keys(require(path.join(dir, "handlers")).HANDLERS).sort(), Object.keys(require("../../app/handlers").HANDLERS).sort());
});

test("the build output carries the tray file where the scheduler looks for it", (t) => {
  const out = temp(t);
  execFileSync(process.execPath, [path.join(RUNTIME, "pack_app_layer.js"), out]);
  const tray = path.join(out, "app", "schedule", "..", "tray_windows.ps1"); // scheduler_daemon.js: __dirname, "..", "tray_windows.ps1"
  assert.ok(fs.existsSync(path.join(out, "app", "schedule", "scheduler_daemon.js")));
  assert.deepStrictEqual(fs.readFileSync(tray), fs.readFileSync(path.join(RUNTIME, "app", "tray_windows.ps1")));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(out, "app-layer-files.json"), "utf8")).assets, ["tray_windows.ps1"]);
});

test("the replay gate refuses an app layer folder that is not there", (t) => {
  const gate = spawnSync(process.execPath, [path.join(RUNTIME, "test", "e2e", "gate_replay.js"), process.execPath, path.join(temp(t), "none")], { encoding: "utf8" });
  assert.strictEqual(gate.status, 2);
  assert.match(gate.stderr, /no app layer in/);
});

test("a part keeps its place: one copy of its state, its own __dirname, its way to files outside the folder", (t) => {
  const sources = {
    "a.js": '#!/usr/bin/env node\n"use strict";\nconst { up } = require("./a/one");\nrequire("./a/two");\nmodule.exports = { up, where: require("./a/one").where };\n',
    "a/one.js": 'let n = 0;\nmodule.exports = { up: () => ++n, where: __dirname, b: require("../b") };\n',
    "a/two.js": 'require("./one").up();\n',
    "b.js": "module.exports = 7;\n",
    "c/far.js": 'module.exports = require("../b") + require("./near");\n', // a folder with no entry file stays as it is
    "c/near.js": "module.exports = 1;\n",
  };
  const dir = temp(t);
  const packed = pack(listed(sources), write(path.join(dir, "src"), sources));
  assert.deepStrictEqual(packed.map((f) => f.name), ["a.js", "b.js", "c/far.js", "c/near.js"]);
  const out = write(path.join(dir, "out"), Object.fromEntries(packed.map((f) => [f.name, f.source])));
  const a = require(path.join(out, "a"));
  assert.strictEqual(a.up(), 2);
  assert.strictEqual(require(path.join(out, "c", "far")), 8);
  assert.strictEqual(path.normalize(a.where), path.join(out, "a"));
});

test("a folder that cannot be joined safely stops the build", (t) => {
  const refuse = (sources, why) => assert.throws(() => pack(listed(sources), write(temp(t), sources)), why);
  refuse({ "a.js": 'require("./a/one");', "a/one.js": "", "b.js": 'require("./a/one");' }, /past its entry file/);
  refuse({ "a.js": 'require("./a/one");', "a/one.js": 'require("../a");' }, /its own entry file/);
  const mixed = write(temp(t), { "a.js": "", "a/one.js": "" });
  assert.throws(() => pack([{ name: "a.js", profile: "default" }, { name: "a/one.js", profile: "in-page" }], mixed), /different profiles/);
});

test("the joined server starts, answers over stdio and lists the tools the source's server lists", async (t) => {
  const { dir } = realLayer(t);
  const ask = [
    { id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list", params: {} },
  ].map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n").join("");
  const [joined, source] = await Promise.all([path.join(dir, "server.js"), path.join(RUNTIME, "app", "server.js")].map(async (entry) => {
    const { stdout, log } = await start(t, [entry], ask);
    const replies = stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const answer = (id) => (replies.find((m) => m.id === id) || assert.fail(`${entry} did not answer ${id}: ${log}`)).result;
    return { hello: answer(1), tools: answer(2).tools };
  }));
  assert.ok(source.tools.some((tool) => tool.name === "execute_skill"));
  assert.deepStrictEqual(joined, source);
});

test("a damaged file the server loads at start-up ends it with exit 1 and says so in the log", async (t) => {
  const server = path.join(RUNTIME, "app", "server.js");
  const inTry = fs.readFileSync(server, "utf8").match(/\ntry \{([^]*?)\n\} catch/)[1];
  const names = new Set([...inTry.matchAll(/require\("(\.\/[^"]+)"\)/g)].map((m) => m[1]).concat("./server/tool_defs"));
  names.delete("./browser"); // loaded earlier too, before the log is open: node itself ends the process
  assert.ok(names.size > 10);
  // The file is damaged only in the started process: node is given broken text in place of it.
  const damage = `const M = require("module"), load = M._extensions[".js"], [, bad, server] = process.argv;
    M._extensions[".js"] = (m, file) => file === bad ? m._compile("const x = {;", file) : load(m, file);
    require(server);`;
  await Promise.all([...names].map(async (name) => {
    const { code, log } = await start(t, ["-e", damage, path.join(RUNTIME, "app", `${name}.js`), server]);
    assert.match(log, /"msg":"runtime_bootstrap_failed"/, name);
    assert.strictEqual(code, 1, name);
  }));
});
