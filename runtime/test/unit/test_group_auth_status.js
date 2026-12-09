// getGroupAuthStatus: each app's saved sign-in as one word, read without opening a browser.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-group-auth-status-"));
process.env.CONXA_DATA_DIR = tmp;
process.env.CONXA_DIR = tmp;

const { getGroupAuthStatus } = require("../../app/browser");

(async () => {
  const group = { id: "g1", name: "Sales", apps: [{ id: "a1", name: "Render" }, { id: "a2", name: "HubSpot" }] };
  const out = await getGroupAuthStatus("acme-auth-status", group, null, {});
  assert.deepStrictEqual(out.map((a) => [a.app, a.state]), [["Render", "missing"], ["HubSpot", "missing"]]);
  console.log("  ✓ an app with no saved sign-in is missing");
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => { console.log(`  ✗ ${e.message}`); process.exit(1); });
