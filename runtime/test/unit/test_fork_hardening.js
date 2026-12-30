"use strict";

// What counts as a popup that asks the person to CHOOSE (Replace / Keep both / Cancel). Who may close what: test_pilot_popups.js.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.CONXA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-fork-hardening-"));
process.env.CONXA_DIR = process.env.CONXA_DATA_DIR;
process.env.CONXA_GATE = "0";

const test = require("node:test");
const assert = require("node:assert");

const fork = require("../../app/popups/fork");

const DECISION = {
  title: "Upload options",
  text: "report.pdf already exists.",
  controls: [{ name: "Replace" }, { name: "Keep both" }, { name: "Cancel" }],
};
const COOKIES = { title: "We use cookies", text: "Cookie preferences", controls: [{ name: "Accept all" }, { name: "Reject all" }] };

// ─── isDecisionDialog ──────────────────────────────────────────────────────────────────────

test("a popup offering several real choices is a decision", () => {
  assert.strictEqual(fork.isDecisionDialog(DECISION), true);
});

test("consent banners, close-only popups, forms and single-button popups are not decisions", () => {
  assert.strictEqual(fork.isDecisionDialog(COOKIES), false);
  assert.strictEqual(fork.isDecisionDialog({ title: "Promo", text: "", controls: [{ name: "Close" }, { name: "Not now" }] }), false);
  assert.strictEqual(fork.isDecisionDialog({ ...DECISION, hasFields: true }), false);
  assert.strictEqual(fork.isDecisionDialog({ title: "Saved", text: "", controls: [{ name: "Got it" }] }), false);
  assert.strictEqual(fork.isDecisionDialog({ ...DECISION, native: true }), false);
  assert.strictEqual(fork.isDecisionDialog(null), false);
});
