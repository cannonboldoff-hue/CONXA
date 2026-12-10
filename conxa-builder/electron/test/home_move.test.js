"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { moveOldHome } = require("../home_move");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "home-move-"));

test("moves everything, rewrites saved paths, removes the old folder", () => {
  const h = tmp();
  const old = path.join(h, ".conxa-build-studio");
  const group = path.join(old, "accounts", "a", "data", "groups");
  fs.mkdirSync(group, { recursive: true });
  fs.writeFileSync(path.join(old, "active_account.json"), "{}");
  fs.writeFileSync(path.join(group, "g.json"), JSON.stringify({ storage_state_path: path.join(old, "accounts", "a", "data", "auth", "builder.json") }));
  const now = path.join(h, ".conxa");
  assert.strictEqual(moveOldHome(now), now);
  assert.ok(!fs.existsSync(old));
  const saved = JSON.parse(fs.readFileSync(path.join(now, "accounts", "a", "data", "groups", "g.json"), "utf8"));
  assert.strictEqual(saved.storage_state_path, path.join(now, "accounts", "a", "data", "auth", "builder.json"));
});

test("a name clash puts everything back and keeps the old folder", () => {
  const h = tmp();
  const old = path.join(h, ".conxa-build-studio");
  fs.mkdirSync(path.join(old, "accounts"), { recursive: true });
  fs.mkdirSync(path.join(old, "deps"), { recursive: true });
  const now = path.join(h, ".conxa");
  fs.mkdirSync(path.join(now, "deps"), { recursive: true });
  assert.strictEqual(moveOldHome(now), old);
  assert.ok(fs.existsSync(path.join(old, "accounts")) && fs.existsSync(path.join(old, "deps")));
  assert.ok(!fs.existsSync(path.join(now, "accounts")));
});

test("no old folder, or a custom home, changes nothing", () => {
  const h = tmp();
  assert.strictEqual(moveOldHome(path.join(h, ".conxa")), path.join(h, ".conxa"));
  assert.strictEqual(moveOldHome(path.join(h, "custom")), path.join(h, "custom"));
});
