// Checks the pure verdict helpers, without the app. Usage: node --test selftest.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockedBy, wrongStop, runsAsked, stale, uncleanEvents } from "./lib.mjs";
import { verdictLine } from "./summary.mjs";

// The three messages below are copied (shortened) from real run history of 2026-12-19.
const stopped = (step, said, target) => `Execution failed at step ${step}: Step ${step} (click) failed: ${said}\nPage URL: x\nRecovery ceiling Tier 2.\nStep intent: {"action":"click","intent":"i","target":{"role":"button","text":"${target}"},"anchors":["${target}"]}\n(run_id: r_1)`;
const covered = { ok: false, kind: "other", message: stopped(5, "Another element was covering the target, so the click couldn't land.", "show actions") };
const tied = { ok: false, kind: "ambiguous", message: stopped(3, "More than one thing on the page looks like what this step uses, so nothing was clicked.", "strip-unused-imports.js") };
const small = { ok: false, kind: "fault:page_size", message: "Execution failed at step 3: Step 3 (click) failed: The browser is not showing the page at its normal size. If the window is minimized, bring it back.\nStep intent: {\"target\":{\"text\":\"strip-unused-imports.js\"}}" };
const dialog = { target: /show actions/i, reason: /covering the target|^decision_needed:/i };
const row = { target: /strip-unused-imports\.js/, reason: /^(ambiguous|not_found):/ };

test("only the intended stop counts", () => {
  assert.equal(wrongStop(covered, dialog), null);
  assert.equal(wrongStop(tied, row), null);
  assert.match(wrongStop(small, row), /another reason/);
  assert.match(wrongStop(covered, row), /another step/);
  assert.match(wrongStop(tied, dialog), /another step/);
  assert.match(wrongStop({ ok: true, message: "Done." }, row), /finished/);
  assert.match(wrongStop({ ok: false, message: small.message.replace(/\(click\)/, "(scroll)") }, row), /click step/);
});

test("a run that needed misses and a retry is not clean", () => {
  const found = [{ event: "resolve", outcome: "found" }, { event: "waited_for_page" }, { event: "recovery_park_resumed" }, { event: "proof" }];
  assert.deepEqual(uncleanEvents(found), []);
  // The events of the EZ-97 run.
  const retried = [{ event: "resolve", outcome: "miss" }, { event: "resolve", outcome: "miss" }, { event: "recovery_attempt" }, { event: "transient_recovered" }];
  assert.deepEqual(uncleanEvents(retried), ["resolve:miss", "recovery_attempt", "transient_recovered"]);
});

test("a run on a minimized window is blocked, not judged", () => {
  assert.match(blockedBy(small), /normal size/);
  assert.equal(blockedBy(covered), null);
});

test("fewer runs than a pass needs, or no break, is never a pass", () => {
  assert.deepEqual(runsAsked([], 4), { count: 4, short: "" });
  assert.equal(runsAsked(["--runs=5"], 3).short, "");
  assert.match(runsAsked(["--runs=1"], 2).short, /1 of the 2/);
  assert.match(runsAsked(["--no-break"], 1).short, /break/);
  for (const bad of ["--runs=0", "--runs=x", "--runs="]) assert.throws(() => runsAsked([bad], 3));
});

test("a reused workflow must be from this pass", () => {
  assert.equal(stale("QA-EZ-W7 create repo 20261220100000", "20261220090000"), false);
  assert.equal(stale("QA-EZ-F4-W7 create repo 20261218220953", "20261220090000"), true);
  assert.equal(stale(undefined, "20261220090000"), true);
});

test("run-all: one line per case, PASS only with exit 0", () => {
  assert.match(verdictLine("W8", { status: 0, stdout: "  x\nW8b PASS \"n\" ok\n" }), /^W8b PASS/);
  assert.match(verdictLine("W1", { status: 127, stdout: "W1 PASS \"n\" ok\n" }), /^W1 FAIL exit 127/);
  assert.match(verdictLine("R2", { status: 1, stdout: "", stderr: "at x\nSyntaxError: bad\nNode.js v20" }), /^R2 FAIL no verdict \(exit 1\): SyntaxError: bad/);
  assert.match(verdictLine("R1", { status: 0, stdout: "  R1 PASS is not a verdict\n" }), /no verdict/);
});
