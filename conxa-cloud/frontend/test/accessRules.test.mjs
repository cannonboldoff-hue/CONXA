// node --experimental-strip-types --test test/accessRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { canSubmit, changeSentence, confirmSentence, listNames, withBuildInRun } from "../src/approvals/accessRules.ts";

const names = { a: "GST Team", b: "TDS Team", c: "VAT Team" };
const who = { first: "Asha", last: "Rao", email: "asha@x.in" };

test("build groups are added to run, run first", () => {
  assert.deepEqual(withBuildInRun(["a"], ["b", "a"]), ["a", "b"]);
});

test("none and none cannot be submitted", () => {
  assert.equal(canSubmit([], []), false);
  assert.equal(canSubmit([], ["a"]), true);
});

test("names join", () => {
  assert.equal(listNames(["a"], names), "GST Team");
  assert.equal(listNames(["a", "b"], names), "GST Team and TDS Team");
  assert.equal(listNames(["a", "b", "c"], names), "GST Team, TDS Team and VAT Team");
});

test("run only sentence", () => {
  assert.equal(
    confirmSentence({ ...who, run: ["a"], build: [], names }),
    "Asha Rao (asha@x.in) will be able to run workflows in GST Team. Asha will see the Chat tab in Conxa, and will not see the Builder tab. We will email Asha an invitation.",
  );
});

test("run and build sentence", () => {
  assert.equal(
    confirmSentence({ ...who, run: ["a"], build: ["b"], names }),
    "Asha Rao (asha@x.in) will be able to run workflows in GST Team and TDS Team and build workflows in TDS Team. Asha will see the Chat and Builder tabs in Conxa. We will email Asha an invitation.",
  );
});

test("change sentence lists only removal", () => {
  assert.equal(
    changeSentence({ first: "Asha", before: { run: ["a", "b"], build: [] }, after: { run: ["a"], build: [] }, names }),
    "Asha will no longer run workflows in TDS Team. Those workflows leave their computer at the next sync.",
  );
});
