"use strict";

// EXEC-30 / PG-42, against a real Chromium page: an unrecorded popup covers the recorded target. The failure payload names
// it, offers no way to close it, and an old-style `dismiss` nomination presses nothing.
//
// Run: node test/e2e/integration_overlay_dismiss.js   (requires Playwright + installed Chromium)

const os = require("os");
const fs = require("fs");
const path = require("path");
const http = require("http");
const assert = require("node:assert");

// Env vars before any app require — recovery.log must land in a throwaway directory
// (same pattern as integration_agent_recovery.js).
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(os.homedir(), ".conxa", "chromium");
}
process.env.CONXA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-overlay-itest-"));
process.env.CONXA_DIR = process.env.CONXA_DATA_DIR;
process.env.CONXA_ACTION_TIMEOUT_MS = "600";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "600";
process.env.CONXA_RECOVERY_LOCATOR_TIMEOUT_MS = "600";

const { chromium } = require("playwright");
const { runPlan, applyStepOverrides } = require("../../app/run");
const { buildFailureResponse } = require("../../app/recovery/failure_response");
const { frameScopedInventory } = require("../../app/resolution");
const { stepAssertions } = require("../../app/proof/assertions");

// The real, recorded target: a compiled identity that matches nothing but its own testid/label —
// so when it's uncovered, only itself can satisfy the click, and when it's covered, the failure
// is purely the overlay's doing (no fallback signal papers over it).
function clickStep() {
  return {
    type: "click",
    identity_bundle: {
      signals: [{ engine: "testid", selector: "[data-testid='go']", durability: 0.95 }],
      fingerprint: { role: "button", aria_label: "Submit Order", data_testid: "go" },
    },
  };
}

function pageHtml(variant) {
  // `promo`: a full-viewport modal with NO role/aria-modal and NOT consent-toolkit shaped, so
  // KNOWN_DISMISS_SELECTORS matches nothing — the exact "unrecognized overlay" case EXEC-30
  // exists for. Carries a safe close control AND a tempting commit control in the same banner,
  // so the test can prove only the close control is ever clicked.
  // `confirm`: a genuine commit-style dialog (role="dialog") — Delete must never be clicked.
  const overlay = variant === "promo"
    ? `<div id="ov" style="position:fixed;inset:0;background:rgba(0,0,0,.85);color:#fff;
         display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center">
         <span>Get 20% off your first order!</span>
         <button aria-label="Close" onclick="document.getElementById('ov').remove()">×</button>
         <button onclick="document.title='BOUGHT'">Buy now</button>
       </div>`
    : `<div id="ov" role="dialog" aria-modal="true" style="position:fixed;inset:0;background:rgba(0,0,0,.85);
         color:#fff;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center">
         <span>Delete this account? This cannot be undone.</span>
         <button onclick="document.title='DELETED'">Delete</button>
         <button onclick="document.getElementById('ov').remove()">Cancel</button>
       </div>`;
  return `<!doctype html><html><head><title>start</title></head><body>
    <button data-testid="go" id="real-submit" aria-label="Submit Order">Submit Order</button>
    ${overlay}
    <script>
      document.querySelector('[data-testid=go]').addEventListener('click', () => { document.title = 'CLICKED'; });
    </script>
  </body></html>`;
}

const quietTracker = { emit: () => {} };

async function main() {
  const server = http.createServer((req, res) => {
    const variant = req.url.replace(/^\//, "") || "promo";
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(pageHtml(variant));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const browser = await chromium.launch({ headless: true });
  let failures = 0;
  const skillDir = fs.mkdtempSync(path.join(os.tmpdir(), "overlay-itest-skill-"));
  const entry = { slug: "overlay-itest", workspace_id: "ws-overlay-itest", skillDir };
  const failureDeps = {
    agentRecoveryEnabled: true, maxRecoveryTier: 4,
    appendRecoveryEvent: () => {}, stepAssertions, frameScopedInventory,
  };

  try {
    // ── Case 1: unrecognized promo modal blocks the target → deterministic failure, and the
    //    failure payload names the overlay and offers a dismiss override ──────────────────────
    {
      const page = await browser.newPage();
      await page.goto(`${base}/promo`, { waitUntil: "domcontentloaded" });
      let threw = null;
      try {
        await runPlan(page, [clickStep()], {}, 0, "itest", { tracker: quietTracker });
      } catch (e) { threw = e; }
      try {
        assert.ok(threw, "expected the covered target to fail");
        assert.notStrictEqual(await page.title(), "CLICKED", "must not have clicked through the overlay");

        const resp = await buildFailureResponse(page, threw, entry, quietTracker, [clickStep()], failureDeps);
        const texts = resp.content.filter(c => c.type === "text").map(c => c.text).join("\n");
        assert.match(texts, /covering the page/i, "failure payload must name the overlay");
        assert.match(texts, /\[overlay\]/, "ranked digest must tag the overlay's own controls");
        assert.doesNotMatch(texts, /"dismiss"/, "must not offer to close it");
        console.log("ok 1 - the popup is named in the failure payload and nothing offers to close it");
      } catch (e) { failures++; console.log("not ok 1 -", e.message); }
      await page.close();
    }

    // ── Case 2: a nomination to close it is ignored, on a promo and on a confirm popup ──────────────
    for (const [variant, dismiss] of [["promo", { selector: 'button[aria-label="Close"]' }], ["promo", { escape: true }], ["confirm", { selector: "text=Delete" }], ["confirm", { selector: "text=Cancel" }]]) {
      const page = await browser.newPage();
      await page.goto(`${base}/${variant}`, { waitUntil: "domcontentloaded" });
      let threw = null;
      try {
        await runPlan(page, applyStepOverrides([clickStep()], { "0": { dismiss } }), {}, 0, "itest", { tracker: quietTracker });
      } catch (e) { threw = e; }
      try {
        assert.ok(threw, "the step must still fail");
        assert.strictEqual(await page.title(), "start", "nothing may be pressed");
        assert.strictEqual(await page.locator("#ov").count(), 1, "the popup must still be open");
        console.log(`ok - ${variant}: ${JSON.stringify(dismiss)} closes nothing`);
      } catch (e) { failures++; console.log(`not ok - ${variant}: ${JSON.stringify(dismiss)}`, e.message); }
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`# tests 5\n# pass ${5 - failures}\n# fail ${failures}`);
  process.exit(failures ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
