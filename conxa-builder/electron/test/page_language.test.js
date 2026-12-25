"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { execFileSync } = require("child_process");

test("pages in the panel name their languages as Chrome does; Conxa's own calls are left alone (PG-11)", () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const out = execFileSync(require("electron"), [path.join(__dirname, "page_language.main.js")], { env, encoding: "utf8", timeout: 60000 });
  const seen = JSON.parse(out.match(/^SEEN (.*)$/m)[1]);
  for (const kind of ["test", "record", "signin"]) {
    assert.strictEqual(seen[`/${kind}`].languages, "en-US,en;q=0.9", kind);
    assert.strictEqual(seen[`/${kind}`].userAgent, seen["/own"].userAgent, kind);
  }
  assert.notStrictEqual(seen["/own"].languages, "en-US,en;q=0.9");
});
