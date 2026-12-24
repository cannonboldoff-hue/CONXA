"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { chromium } = require("playwright");
const { loadInstallId } = require("../../app/install_identity");
const { runPlan } = require("../../app/run");

let passed = 0;
let failed = 0;

async function test(label, fn) {
  try {
    await fn();
    console.log(`  ✓ ${label}`);
    passed++;
  } catch (e) {
    console.error(`  ✗ ${label}`);
    console.error(`    ${e.stack || e.message}`);
    failed++;
  }
}

(async () => {
  console.log("dashboard telemetry:");

  await test("install id is persisted and reused", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-install-id-"));
    try {
      const first = loadInstallId(dir);
      const second = loadInstallId(dir);
      assert.equal(first, second);
      assert.match(first, /^[A-Za-z0-9_-]{12,96}$/);
      assert.equal(fs.readFileSync(path.join(dir, "identity", "install_id"), "utf8").trim(), first);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // Two "Save" buttons tie page-wide; the one in the open dialog is taken, a zero-token heal.
  await test("dialog scope recovery emits selector telemetry", async () => {
    const events = [];
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent(`<button class=go>Save</button><div role=dialog style="position:fixed;inset:0;background:#fff">
        <button class=go onclick="this.closest('div').remove()">Save</button></div>`);
      const result = await runPlan(
        page,
        [{
          type: "click",
          selector: "button.go",
          identity_bundle: { signals: [{ engine: "css", selector: "button.go", durability: 0.9 }],
            fingerprint: { role: "button", tag: "button", inner_text: "Save" } },
        }],
        {},
        0,
        "workflow-a",
        { tracker: { emit: (event, fields) => events.push({ event, ...fields }) } },
      );

      assert.equal(result.recoveredSteps, 1);
      assert.deepEqual(events.filter((event) => event.event === "rec_ok"), [
        { event: "rec_ok", si: 0, sc: "selector" },
      ]);
    } finally {
      await browser.close();
    }
  });

  const total = passed + failed;
  console.log(`\n${passed}/${total} passed`);
  process.exit(failed > 0 ? 1 : 0);
})();
