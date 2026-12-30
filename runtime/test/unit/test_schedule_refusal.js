"use strict";

// MD-18: a workflow that only asks "go ahead?" was refused a schedule with words about an AI agent and its folder name.

const test = require("node:test");
const assert = require("node:assert");

const { scheduleRefusal } = require("../../app/run");

const yes = { type: "agent_span", allowed: [], answer: { on_failure: "abort", schema: {
  type: "object", properties: { confirmed: { type: "boolean", enum: [true] } }, required: ["confirmed"] } } };
const ai = { type: "agent_span", allowed: ["click"] };

test("a workflow that asks for a yes says so, and nothing about an AI", () => {
  const said = scheduleRefusal("Send the form", [{ type: "click" }, yes, { type: "click" }]);
  assert.match(said, /^"Send the form" asks for your yes/);
  assert.doesNotMatch(said, /\bAI\b|agent/i);
});

test("a workflow with a part an AI carries out says that", () => {
  assert.match(scheduleRefusal("Send the form", [yes, ai]), /an AI carries out/);
});

test("with no name it never falls back to the folder name", () => {
  assert.match(scheduleRefusal("", [yes]), /^This workflow asks for your yes/);
});

test("an AI part inside a loop, a branch or a popup option is seen too", () => {
  for (const inner of [{ type: "for_each", body: [ai] }, { type: "if_present", steps: [ai] },
    { type: "try_dismiss", options: [{ steps: [ai] }] }, { type: "outcome_fork", states: [{ options: [{ steps: [ai] }] }] }]) {
    assert.match(scheduleRefusal("Send the form", [yes, inner]), /an AI carries out/, inner.type);
  }
});

test("a run that ended for a sign-in records that, so whoever follows it need not read the words", () => {
  const registry = require("../../app/runs/run_registry");
  const lost = { step_index: null, apps: [{ name: "Salesforce" }], not_started: true };
  registry.recordCallResult("r_si", "s", { content: [{ type: "text", text: "not signed in (run_id: r_si)" }], _meta: { "conxa/session_expired": lost } }, { continuation: true });
  assert.deepStrictEqual(registry.status("r_si").sign_in, lost);
});
