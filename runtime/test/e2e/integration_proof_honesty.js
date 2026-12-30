"use strict";

// P1-H on a real Chromium page: a run never says "Done" for something it did not prove.
//   later-step proof (the row case), the goal check, per-item "partly done", the recorded request address,
//   a box that reformats a number, and error text beside a field outside a form.
//
// Run: node test/e2e/integration_proof_honesty.js   (requires Playwright + installed Chromium)

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const assert = require("node:assert");

const conxaChromium = path.join(os.homedir(), ".conxa", "chromium");
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(conxaChromium)) process.env.PLAYWRIGHT_BROWSERS_PATH = conxaChromium;
process.env.CONXA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-proof-honesty-"));
process.env.CONXA_DIR = process.env.CONXA_DATA_DIR;
process.env.CONXA_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_SECONDARY_ACTION_TIMEOUT_MS = "800";
process.env.CONXA_RECOVERY_LOCATOR_TIMEOUT_MS = "800";

const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");
const pageScripts = require("../../app/page_scripts");
const { verifyStep } = require("../../app/proof/assertions");

// ?save=broken: Save adds no row. ?row=old: the table already has "Alpha". The name "bad.txt" is never added.
// ?bar=1: Save leaves a progress bar that never moves, so the completion wait lets go without calling it done and no
// check can tell whether the save worked. (With nothing at all on screen the short wait itself answers "completed".)
const PAGE = `<!doctype html><html><head><title>t</title></head><body>
<input data-testid="name" aria-label="Name"><button data-testid="save">Save</button>
<input data-testid="amount" aria-label="Amount"><button data-testid="send">Send</button>
<button data-testid="post">Post</button><button data-testid="close">Close</button><div id="panel"></div>
<input data-testid="keep" aria-label="Kept"><button data-testid="store">Store</button><button data-testid="go">Go</button>
<button data-testid="report">Report</button><p id="note"></p><span id="clock"></span>
<table id="items"><tbody></tbody></table>
<script>
  const q = new URLSearchParams(location.search);
  const el = (id) => document.querySelector('[data-testid="' + id + '"]');
  const addRow = (name) => {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td></td><td><button data-testid="open">Open</button></td>';
    tr.firstChild.textContent = name;
    tr.querySelector('button').onclick = () => { document.title = 'opened ' + name; };
    document.querySelector('#items tbody').appendChild(tr);
  };
  if (q.get('row') === 'old') addRow('Alpha');
  el('save').onclick = () => {
    const name = el('name').value;
    if (q.get('bar')) document.getElementById('panel').innerHTML = '<div role="progressbar" aria-valuenow="50" style="width:100px;height:10px;background:#000"></div>';
    if (q.get('save') === 'broken') return; // no row, no message
    el('name').value = '';
    if (name !== 'bad.txt') addRow(name);
    if (!q.get('bar')) document.getElementById('panel').textContent = 'Item saved';
  };
  el('close').onclick = () => { document.getElementById('panel').textContent = ''; };
  el('amount').addEventListener('blur', (e) => {
    const n = Number(e.target.value.replace(/,/g, ''));
    if (e.target.value) e.target.value = (q.get('amount') === 'wrong' ? n * 10 : n).toLocaleString('en-US', { minimumFractionDigits: 2 });
  });
  el('send').onclick = () => { document.title = 'sent'; };
  el('keep').value = localStorage.getItem('keep') || '';
  el('store').onclick = () => localStorage.setItem('keep', el('keep').value);
  el('go').onclick = () => history.pushState({}, '', '/orders/42');
  // LFB-033: a result written into a plain paragraph (no status region); ?clock=1 adds a ticking clock under 20 characters.
  el('report').onclick = () => fetch('/items/' + Date.now(), { method: 'POST' }).then(() => { document.getElementById('note').textContent = 'Report ready for Acme, quarter four'; });
  if (q.get('clock')) setInterval(() => { document.getElementById('clock').textContent = new Date().toISOString().slice(11, 19); }, 200);
  el('post').onclick = () => fetch('/items/' + Date.now(), { method: 'POST' });
</script></body></html>`;

const target = (testid, role, name) => ({
  identity_bundle: {
    signals: [{ engine: "testid", selector: `internal:testid=[data-testid="${testid}"]`, durability: 0.99, orthogonality_class: "test-contract" }],
    fingerprint: { data_testid: testid, role, aria_label: name }, stable_hash: "", frame_chain: [],
  },
});
const click = (testid, name, extra = {}) => ({ type: "click", intent: name, source_step_key: `${testid}#0`, ...target(testid, "button", name), ...extra });
const type = (testid, name, value) => ({ type: "type", value, intent: `Type ${name}`, source_step_key: `type_${testid}#0`, ...target(testid, "textbox", name) });
const veto = { id: "c9", rung: "completed", witness: "renderer", role: "veto", probe: { type: "failure_signal" } };
const effect = (kind, checks, rung = "completed") => ({ validation: { effect: { kind, required_rung: rung, checks: [...checks, veto] } } });

const openRow = (name = "{{item}}") => click("open", "Open the row", {
  source_step_key: "open#0",
  entity_binding: { container_selector: "table#items tr", identifier: name, source: "input", confirmed: true },
});
const saveProvenLater = () => click("save", "Save", {
  destructive: true,
  ...effect("save", [{ id: "c1", rung: "completed", witness: "later_step", probe: { type: "later_step", row_step: "open#0", key: "{{item}}" } }]),
});

const events = [];
const tracker = { emit: (e, f) => events.push({ e, ...f }) };

async function main() {
  const server = http.createServer((req, res) => {
    res.writeHead(req.method === "POST" ? 201 : 200, { "Content-Type": req.method === "POST" ? "application/json" : "text/html" });
    res.end(req.method === "POST" ? "{}" : PAGE);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  let failures = 0;
  let total = 0;

  const run = async (query, steps, inputs = {}) => {
    const page = await context.newPage();
    await page.goto(base + query);
    try {
      return { page, result: await runPlan(page, steps, inputs, 0, "proof-honesty", { tracker, context }) };
    } catch (error) {
      return { page, error };
    }
  };
  const check = async (name, fn) => {
    total++;
    try { await fn(); console.log(`ok ${total} - ${name}`); } catch (e) { failures++; console.log(`not ok ${total} - ${name}: ${e.message}`); }
  };

  try {
    await check("a save no check can read is proven by the later step that opens its new row", async () => {
      const { page, result, error } = await run("?bar=1", [type("name", "Name", "{{item}}"), saveProvenLater(), openRow()], { item: "Alpha" });
      assert.ok(!error, error && error.message);
      assert.strictEqual(await page.title(), "opened Alpha");
      assert.strictEqual(result.proof.steps.find((s) => s.index === 1).verdict, "proven");
      assert.ok(!result.proof.notes.some((n) => n.includes('"Save"')), result.proof.notes.join());
    });

    await check("a save that did nothing ends on the save, as couldn't confirm", async () => {
      const { error } = await run("?bar=1&save=broken", [type("name", "Name", "{{item}}"), saveProvenLater(), openRow()], { item: "Alpha" });
      assert.ok(error, "the run must not succeed");
      assert.strictEqual(error.couldntConfirm, true);
      assert.strictEqual(error.failedAt, 1);
      assert.match(error.message, /couldn't confirm/i);
    });

    await check("a row that was already there proves nothing: the run stops at the save, nothing later runs", async () => {
      const { page, error } = await run("?bar=1&row=old&save=broken", [type("name", "Name", "{{item}}"), saveProvenLater(), openRow()], { item: "Alpha" });
      assert.ok(error && error.couldntConfirm && error.failedAt === 1, error && error.message);
      assert.notStrictEqual(await page.title(), "opened Alpha");
    });

    await check("a quiet screen alone never proves a step that cannot be undone; a safe step is unchanged", async () => {
      const save = (destructive) => [type("name", "Name", "{{item}}"),
        click("save", "Save", { destructive, ...effect("save", []) }), click("close", "Close")];
      const risky = await run("?save=broken", save(true), { item: "Beta" });
      assert.ok(risky.error && risky.error.couldntConfirm && risky.error.failedAt === 1, risky.error ? risky.error.message : "a Save that did nothing ended Done");
      const safe = await run("?save=broken", save(false), { item: "Beta" });
      assert.ok(!safe.error, safe.error && safe.error.message);
      // The same Save with a check that finds the result itself passes: the row is on the page.
      const withProof = [type("name", "Name", "{{item}}"), click("save", "Save", { destructive: true,
        ...effect("save", [{ id: "c1", rung: "completed", witness: "renderer", probe: { type: "row_with_identity", key: "{{item}}", delta: 1 } }]) }), click("close", "Close")];
      const worked = await run("", withProof, { item: "Beta" });
      assert.ok(!worked.error, worked.error && worked.error.message);
    });

    const goalStep = (goal) => ({ ...click("save", "Save"), validation: { assertions: [{ type: "text_present", target: "Item saved", required: true, goal }] } });

    await check("goal words still on the final page: done", async () => {
      const { error } = await run("", [goalStep(true)]);
      assert.ok(!error, error && error.message);
    });

    await check("goal words gone by the end: couldn't confirm; without the goal mark the same run passes", async () => {
      const { error } = await run("", [goalStep(true), click("close", "Close")]);
      assert.ok(error && error.couldntConfirm, "the goal check must stop it");
      assert.match(error.message, /at the end the page did not show that it worked: the words "Item saved"/);
      const plain = await run("", [goalStep(false), click("close", "Close")]);
      assert.ok(!plain.error, plain.error && plain.error.message);
    });

    const loop = (onRowError) => ({
      type: "for_each", items: "files", as: "item", max_iterations: 5, ...(onRowError ? { on_row_error: onRowError } : {}),
      steps: [type("name", "Name", "{{item_id}}"), click("save", "Save"), openRow("{{item_id}}")],
    });

    await check("a list that skips a failed item ends partly done and hands back only the unfinished one", async () => {
      const { result, error } = await run("", [loop("continue")], { files: "a.txt, bad.txt, c.txt" });
      assert.ok(!error, error && error.message);
      assert.strictEqual(result.proof.partly, true);
      const [report] = result.proof.items;
      assert.deepStrictEqual(report.items.map((x) => x.item), ["a.txt", "bad.txt", "c.txt"]);
      assert.deepStrictEqual(report.items.map((x) => x.status === "done"), [true, false, true]);
    });

    await check("a list that stops at a failed item names what is done, failed and not started", async () => {
      const { error } = await run("", [loop()], { files: "a.txt, bad.txt, c.txt" });
      assert.ok(error && error.partlyDone, error ? error.message : "must not succeed");
      const [report] = error.items;
      assert.strictEqual(report.items[0].status, "done");
      assert.notStrictEqual(report.items[1].status, "done");
      assert.strictEqual(report.items[2].status, "not_started");
      assert.ok(report.redo.files.includes("c.txt") && !report.redo.files.includes("a.txt"));
    });

    const post = (route) => click("post", "Post", {
      destructive: true,
      ...effect("send", [{ id: "c1", rung: "completed", witness: "transport", probe: { type: "request_chain", method: "mutating", status: "2xx", route } }]),
    });

    await check("the recorded request address answers the check; another address does not", async () => {
      const answerOf = async (route) => {
        const { result, error } = await run("", [post(route)]);
        assert.ok(!error, error && error.message);
        return result.proof.steps[0].checks.find((c) => c.id === "c1").answer;
      };
      assert.strictEqual(await answerOf("POST /items/:id"), "yes");
      assert.notStrictEqual(await answerOf("POST /orders"), "yes", "an unrelated request must not answer the check");
    });

    // LFB-033: a last click whose own recorded words show on the page is Done; one that only sent a request, or that shows new
    // words nothing asked for (an error line looks the same), is "couldn't confirm".
    const ownCheck = { validation: { assertions: [{ type: "text_present", target: "Report ready for Acme", required: false }] } };
    const lastClick = async (query, step) => {
      const { result, error } = await run(query, [step]);
      return error ? (error.couldntConfirm ? "couldnt_confirm" : `failed: ${error.message}`) : result.proof.steps[0].verdict;
    };

    await check("a last click whose result shows in a plain paragraph is proven by a check of its own, not by new words alone", async () => {
      assert.strictEqual(await lastClick("", click("report", "Report", ownCheck)), "proven");
      assert.strictEqual(await lastClick("", click("report", "Report")), "couldnt_confirm");
    });

    await check("a last click that only sends a request stays couldn't confirm, ticking clock or not", async () => {
      assert.strictEqual(await lastClick("", click("post", "Post")), "couldnt_confirm");
      assert.strictEqual(await lastClick("?clock=1", click("post", "Post")), "couldnt_confirm");
    });

    const send = () => click("send", "Send", { handler_hints: { recheck_typed: ["type_amount#0"] } });

    await check("a box that rewrites the same number when left does not stop the send; a changed number does", async () => {
      const steps = () => [type("amount", "Amount", "{{amount}}"), click("close", "Close"), send()];
      const ok = await run("", steps(), { amount: "1000" });
      assert.ok(!ok.error, ok.error && ok.error.message);
      assert.strictEqual(await ok.page.inputValue('[data-testid="amount"]'), "1,000.00");
      const wrong = await run("?amount=wrong", steps(), { amount: "1000" });
      assert.ok(wrong.error && wrong.error.faultKind === "box_changed", wrong.error ? wrong.error.message : "must stop");
      assert.notStrictEqual(await wrong.page.title(), "sent");
    });

    await check("error text beside a field is read outside a form too, a page-wide banner is not", async () => {
      const page = await context.newPage();
      await page.setContent(`<div><label for="e">Email</label><input id="e"><div class="field-error">Email is required</div></div>
        <div><input id="a"><input id="b"><div class="error-banner">Something must be wrong</div></div>`);
      const probe = await page.evaluate(pageScripts.faultProbe);
      assert.deepStrictEqual(probe.invalid, ["Email is required"]);
      assert.deepStrictEqual(probe.fields, [{ field: "Email", text: "Email is required" }]);
    });
    // The proof picker's own checks (result_probes.js), asked of a real page.
    const answers = async (query, steps, inputs) => {
      const { result, error } = await run(query, steps, inputs);
      const proofSteps = (error ? error.proof && error.proof.steps : result.proof.steps) || [];
      const step = proofSteps.find((s) => s.checks.some((c) => c.id === "c1"));
      return step ? step.checks.find((c) => c.id === "c1").answer : `no proof (${error && error.message})`;
    };
    const probeStep = (testid, name, witness, probe) => click(testid, name, effect("save", [{ id: "c1", rung: "completed", witness, probe }], "accepted"));

    await check("row_with_identity: yes when the name shows once more, no when the save did nothing", async () => {
      const steps = () => [type("name", "Name", "{{item}}"), probeStep("save", "Save", "renderer", { type: "row_with_identity", key: "{{item}}", delta: 1 })];
      assert.strictEqual(await answers("", steps(), { item: "Gamma" }), "yes");
      assert.strictEqual(await answers("?save=broken", steps(), { item: "Gamma" }), "no");
    });

    await check("url_stays: yes after the page moves to the recorded address, no when it does not move", async () => {
      assert.strictEqual(await answers("", [probeStep("go", "Go", "renderer", { type: "url_stays", pattern: "/orders/[^/?#]+" })]), "yes");
      assert.strictEqual(await answers("", [probeStep("store", "Store", "renderer", { type: "url_stays", pattern: "/orders/[^/?#]+" })]), "no");
    });

    await check("value_equals: yes when a fresh copy of the page still holds the value, no when it was not stored", async () => {
      const probe = { type: "value_equals", field_step: "type_keep#0", value: "{{kept}}" };
      assert.strictEqual(await answers("", [type("keep", "Kept", "{{kept}}"), probeStep("store", "Store", "fresh_look", probe)], { kept: "persist-me" }), "yes");
      assert.strictEqual(await answers("", [type("keep", "Kept", "{{kept}}"), probeStep("close", "Close", "fresh_look", probe)], { kept: "never-stored" }), "no");
    });

    await check("'the date is gone' is not true while the page writes that date another way", async () => {
      const page = await context.newPage();
      const gone = async (html) => {
        await page.setContent(html);
        return (await verifyStep(page, { validation: { assertions: [{ type: "text_absent", target: "21 Nov 2026", timeout_ms: 900 }] } }, {})).pass;
      };
      assert.strictEqual(await gone("<p>Due 11/21/2026</p>"), false);
      assert.strictEqual(await gone("<p>Due 11/22/2026</p>"), true);
    });
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`# tests ${total}\n# pass ${total - failures}\n# fail ${failures}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
