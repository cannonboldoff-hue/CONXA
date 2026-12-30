"use strict";
// The shipped app layer has each folder of parts joined back into its entry file (pack_app_layer.js): same modules, same
// exports, few files.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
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
const listed = (sources) => Object.keys(sources).map((name) => ({ name, profile: "default" }));

test("the real app layer: every folder that has an entry file is gone, and the entries export what the source exports", (t) => {
  // Inside runtime/, so a packed file finds the host modules the source does.
  const dir = fs.mkdtempSync(path.join(RUNTIME, "test", ".packed-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const packed = pack(files);
  const names = packed.map((f) => f.name);
  for (const entry of ["run", "server", "handlers", "browser", "resolution", "page_scripts"]) {
    assert.ok(names.includes(`${entry}.js`));
    assert.deepStrictEqual(names.filter((n) => n.startsWith(`${entry}/`)), []);
  }
  write(dir, Object.fromEntries(packed.map((f) => [f.name, f.source])));
  fs.writeFileSync(path.join(dir, "package.json"), "{}");
  for (const entry of ["run", "handlers", "browser", "resolution", "page_scripts"]) {
    const source = require(`../../app/${entry}`), joined = require(path.join(dir, entry));
    assert.deepStrictEqual(Object.keys(joined), Object.keys(source));
    if (entry === "page_scripts") {
      for (const k of Object.keys(source)) assert.strictEqual(String(joined[k]), String(source[k]).replace(/\r\n/g, "\n"), k);
    }
  }
  assert.deepStrictEqual(Object.keys(require(path.join(dir, "handlers")).HANDLERS).sort(), Object.keys(require("../../app/handlers").HANDLERS).sort());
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
