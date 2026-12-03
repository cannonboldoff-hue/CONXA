"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { merge } = require("../scripts/merge-latest-mac");

const arm = { version: "1.2.3", files: [{ url: "S-1.2.3-arm64.zip", sha512: "a" }, { url: "S-1.2.3-arm64.dmg", sha512: "b" }], path: "S-1.2.3-arm64.zip", sha512: "a" };
const x64 = { version: "1.2.3", files: [{ url: "S-1.2.3-x64.zip", sha512: "c" }, { url: "S-1.2.3-x64.dmg", sha512: "d" }], path: "S-1.2.3-x64.zip", sha512: "c" };

test("merge joins both chips' files and keeps the first file's top-level fields", () => {
  const m = merge([arm, x64]);
  assert.deepStrictEqual(m.files.map((f) => f.url), [
    "S-1.2.3-arm64.zip", "S-1.2.3-arm64.dmg", "S-1.2.3-x64.zip", "S-1.2.3-x64.dmg",
  ]);
  assert.strictEqual(m.path, "S-1.2.3-arm64.zip");
});

test("merge does not repeat a file given twice", () => {
  assert.strictEqual(merge([arm, arm]).files.length, 2);
});

test("merge refuses two different versions", () => {
  assert.throws(() => merge([arm, { ...x64, version: "9.9.9" }]), /version mismatch/);
});
