"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { createCatalog } = require("../catalog");

const installed = [
  { skill: "quote", workspace_id: "org_a" },
  { skill: "payroll", workspace_id: "org_a" },
  { skill: "mine", workspace_id: null },
];

test("only the workflows the cloud allows are listed and runnable", async () => {
  const catalog = createCatalog(async () => ({ all: false, skills: ["quote"] }));
  assert.deepStrictEqual((await catalog.filter(installed)).map((s) => s.skill), ["quote", "mine"]);
  assert.strictEqual(await catalog.allows("payroll", "org_a"), false);
});

test("no access hides the workspace; no connection hides nothing", async () => {
  const refused = createCatalog(async () => { throw Object.assign(new Error("x"), { status: 403 }); });
  assert.deepStrictEqual((await refused.filter(installed)).map((s) => s.skill), ["mine"]);
  const offline = createCatalog(async () => { throw new Error("network"); });
  assert.strictEqual((await offline.filter(installed)).length, 3);
});
