"use strict";
// A forced sign-in (My applications) starts that app signed out but keeps every other app's cookies, so
// "Sign in with Google" stays one click.
const test = require("node:test");
const assert = require("node:assert");
const { _withoutHosts } = require("../../app/browser");

const bucket = {
  cookies: [
    { name: "SID", domain: ".google.com" },
    { name: "cloud.session", domain: ".atlassian.com" },
    { name: "jira", domain: "team.atlassian.net" },
  ],
  origins: [{ origin: "https://accounts.google.com" }, { origin: "https://team.atlassian.net" }],
};

test("forced sign-in of Jira keeps Google's cookies and drops Jira's own", () => {
  const s = _withoutHosts(bucket, ["id.atlassian.com", "team.atlassian.net"]);
  assert.deepStrictEqual(s.cookies.map((c) => c.name), ["SID"]);
  assert.deepStrictEqual(s.origins.map((o) => o.origin), ["https://accounts.google.com"]);
});

test("forced Google sign-in seeds no Google cookies", () => {
  const s = _withoutHosts(bucket, ["accounts.google.com", "google.com"]);
  assert.deepStrictEqual(s.cookies.map((c) => c.name), ["cloud.session", "jira"]);
  assert.deepStrictEqual(s.origins.map((o) => o.origin), ["https://team.atlassian.net"]);
});

const { _closedEndsWait } = require("../../app/browser");

test("a closed sign-in window ends the wait in the app even with a learned sign-in check (BUG-23)", () => {
  assert.strictEqual(_closedEndsWait({ authDefinition: { x: 1 }, hostOwned: true }), true);
  assert.strictEqual(_closedEndsWait({ authDefinition: null, hostOwned: false }), true);
  assert.strictEqual(_closedEndsWait({ authDefinition: { x: 1 }, hostOwned: false }), false);
});
