"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const GUARD = path.join(__dirname, "..", "..", "app", "check_page_eval_seam.js");

test("check_page_eval_seam passes against the current runtime/app/ tree", () => {
  const out = execFileSync(process.execPath, [GUARD], { encoding: "utf8" });
  assert.match(out, /check_page_eval_seam: OK/);
});

test("countOn/evalOn are exported from page_eval.js and honor a deadline", async () => {
  const { countOn, evalOn, EVAL_TIMED_OUT } = require("../../app/page/page_eval");
  const hungLocator = { count: () => new Promise(() => {}) };
  const started = Date.now();
  const r = await countOn(hungLocator, 40);
  assert.strictEqual(r, EVAL_TIMED_OUT);
  assert.ok(Date.now() - started < 500, "countOn must not hang past its deadline");

  const hungTarget = { evaluate: () => new Promise(() => {}) };
  const r2 = await evalOn(hungTarget, () => 1, undefined, 40);
  assert.strictEqual(r2, EVAL_TIMED_OUT);
});

test("check_page_eval_seam reads subfolders: bad calls fail there, ../page_scripts passes, page_scripts/ is left alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seam-"));
  const put = (rel, src) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), src);
  };
  const run = () => spawnSync(process.execPath, [path.join(dir, "check_page_eval_seam.js")], { encoding: "utf8" });
  try {
    fs.copyFileSync(GUARD, path.join(dir, "check_page_eval_seam.js"));
    put("page_scripts/dom.js", "const f = (el) => el.evaluate();");
    put("run/ok.js", 'const { rafStable } = require("../page_scripts");\nevalOn(el, rafStable);\nevalOn(el, pageScripts.isDisabled);');
    assert.strictEqual(run().status, 0, run().stderr);
    put("run/bad.js", "page.evaluate(f);\nevalOn(el, (node) => node.id);");
    const out = run();
    assert.strictEqual(out.status, 1);
    assert.match(out.stderr, /run\/bad\.js:1: bare \.evaluate/);
    assert.match(out.stderr, /run\/bad\.js:2: evalOn\(\) runs/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
