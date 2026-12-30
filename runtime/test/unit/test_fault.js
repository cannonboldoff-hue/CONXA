"use strict";
// EXEC-49 P3: a step that fails because the APP refused (403, offline, a rejected form) stops the run
// with a typed reason before the recovery cascade; a plain selector miss, a decision popup and a stale
// alert on a step that never acted are NOT faults.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.CONXA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-fault-"));
process.env.CONXA_DIR = process.env.CONXA_DATA_DIR;
process.env.CONXA_GATE = "0";

const test = require("node:test");
const assert = require("node:assert");

const pageScripts = require("../../app/page_scripts");
const pageStatus = require("../../app/page/page_status");
const { classifyFault, faultMessage, statusKind } = require("../../app/proof/fault_classify");
const { detectFault, runPlan } = require("../../app/run");

// ─── fault_classify (pure) ─────────────────────────────────────────────────────────────────

test("statusKind maps the refusals that mean something and ignores the rest", () => {
  assert.strictEqual(statusKind(401), "auth_expired");
  assert.strictEqual(statusKind(403), "no_permission");
  assert.strictEqual(statusKind(404), "not_found");
  assert.strictEqual(statusKind(429), "rate_limited");
  assert.strictEqual(statusKind(503), "network");
  assert.strictEqual(statusKind(200), null);
  assert.strictEqual(statusKind(400), null);
  assert.strictEqual(statusKind(undefined), null);
});

test("offline and a fresh status count for any step, even one that never acted", () => {
  assert.strictEqual(classifyFault({ offline: true }).kind, "network");
  assert.strictEqual(classifyFault({ status: 403, mayHaveActed: false }).kind, "no_permission");
});

test("alert text counts only when the step may already have acted", () => {
  const alerts = ["Name already exists. Choose another."];
  assert.strictEqual(classifyFault({ alerts, mayHaveActed: true }).kind, "duplicate");
  assert.strictEqual(classifyFault({ alerts, mayHaveActed: false }), null, "a stale alert is not this step's doing");
});

test("each text kind is recognised, most specific first", () => {
  const kind = (t) => (classifyFault({ alerts: [t], mayHaveActed: true }) || { kind: null }).kind;
  assert.strictEqual(kind("Your session has expired. Please sign in again."), "auth_expired");
  assert.strictEqual(kind("You don't have permission to do that"), "no_permission");
  assert.strictEqual(kind("Too many requests, slow down"), "rate_limited");
  assert.strictEqual(kind("Network error: failed to fetch"), "network");
  assert.strictEqual(kind("This project no longer exists"), "not_found");
  assert.strictEqual(kind("Email is invalid"), "validation");
  assert.strictEqual(kind("Saved successfully"), null);
  assert.strictEqual(kind(""), null);
});

test("faultMessage is plain and quotes the app's own words", () => {
  assert.match(faultMessage({ kind: "duplicate", source: "text", evidence: "Name already exists" }), /already exists: "Name already exists"/);
  assert.match(faultMessage({ kind: "no_permission", source: "status", evidence: "the app answered with status 403" }), /don't have access.*403/);
});

// ─── page_status ───────────────────────────────────────────────────────────────────────────

function respPage(responses) {
  const handlers = {};
  const page = { on: (ev, fn) => { handlers[ev] = fn; }, mainFrame: () => "main" };
  pageStatus.attach(page);
  const feed = (r) => handlers.response({
    status: () => r.status,
    request: () => ({ isNavigationRequest: () => !!r.nav, resourceType: () => r.type || "document" }),
    frame: () => (r.nav ? "main" : "other"),
  });
  responses.forEach(feed);
  return { page, feed };
}

test("page_status keeps a main-frame 4xx/5xx, and a good page load clears it", () => {
  const { page, feed } = respPage([{ status: 403, nav: true }]);
  assert.strictEqual(pageStatus.recent(page, 0).status, 403);
  feed({ status: 200, nav: true });
  assert.strictEqual(pageStatus.recent(page, 0), null);
});

test("page_status ignores a background 404 and non-xhr resources, keeps an xhr 401/429/5xx", () => {
  const { page, feed } = respPage([{ status: 404, type: "xhr" }, { status: 500, type: "image" }]);
  assert.strictEqual(pageStatus.recent(page, 0), null);
  feed({ status: 429, type: "fetch" });
  assert.strictEqual(pageStatus.recent(page, 0).status, 429);
});

test("page_status only returns a refusal that arrived after the step started", () => {
  const { page } = respPage([{ status: 403, nav: true }]);
  assert.strictEqual(pageStatus.recent(page, Date.now() + 60_000), null);
});

// ─── faultProbe (runs in the page realm) ───────────────────────────────────────────────────

test("faultProbe is a self-contained function the page can parse on its own", () => {
  assert.strictEqual(typeof pageScripts.faultProbe, "function");
  assert.doesNotThrow(() => new Function(`return (${pageScripts.faultProbe.toString()})`)());
});

// ─── detectFault ───────────────────────────────────────────────────────────────────────────

function mockPage({ dialog = null, fault = { offline: false, alerts: [], invalid: [] } } = {}) {
  return {
    url: () => "https://app.test/projects",
    title: async () => "Projects",
    on: () => {},
    mainFrame: () => "main",
    context: () => ({ on: () => {} }),
    waitForLoadState: async () => {},
    evaluate: async (fn) => {
      if (fn === pageScripts.dialogProbe) return dialog;
      if (fn === pageScripts.faultProbe) return fault;
      return null;
    },
  };
}
const CTX = { dialogQueue: [] };

test("detectFault: an alert on a step that acted is a fault; a clean page is not", async () => {
  const page = mockPage({ fault: { offline: false, alerts: ["Name already exists"], invalid: [] } });
  assert.strictEqual((await detectFault(CTX, page, { type: "click" }, { mayHaveActed: true, sinceMs: 0 })).kind, "duplicate");
  assert.strictEqual(await detectFault(CTX, page, { type: "click" }, { mayHaveActed: false, sinceMs: 0 }), null);
  assert.strictEqual(await detectFault(CTX, mockPage(), { type: "click" }, { mayHaveActed: true, sinceMs: 0 }), null);
});

test("detectFault: an aria-invalid message counts like an alert", async () => {
  const page = mockPage({ fault: { offline: false, alerts: [], invalid: ["Email is invalid"] } });
  assert.strictEqual((await detectFault(CTX, page, { type: "type" }, { mayHaveActed: true, sinceMs: 0 })).kind, "validation");
});

test("detectFault: a rejection names the field it is about (BUILD-107 (2))", async () => {
  const page = mockPage({ fault: { offline: false, alerts: [], invalid: ["Email is invalid"], fields: [{ field: "Email", text: "Email is invalid" }] } });
  const f = await detectFault(CTX, page, { type: "click" }, { mayHaveActed: true, sinceMs: 0 });
  assert.strictEqual(f.field, "Email");
  assert.strictEqual(faultMessage(f), `The app rejected what was entered in "Email": "Email is invalid"`);
});

test("detectFault: the browser's own refusal of a field is a rejected form, only for a step that acted (BUILD-107 (1))", async () => {
  const fault = { offline: false, alerts: [], invalid: [], fields: [{ field: "Name", text: "Please fill out this field.", native: true }] };
  const f = await detectFault(CTX, mockPage({ fault }), { type: "click" }, { mayHaveActed: true, sinceMs: 0 });
  assert.deepStrictEqual([f.kind, f.field], ["validation", "Name"]);
  assert.strictEqual(await detectFault(CTX, mockPage({ fault }), { type: "click" }, { mayHaveActed: false, sinceMs: 0 }), null);
});

test("alert wordings are not mislabelled (BUILD-107 (5))", () => {
  const kind = (t) => (classifyFault({ alerts: [t], mayHaveActed: true }) || { kind: null }).kind;
  assert.strictEqual(kind("Something went wrong. Please try again later."), null, "not 'too many requests'");
  assert.strictEqual(kind("Try again in 30 seconds"), "rate_limited");
  assert.strictEqual(kind("You must be signed in to do that"), "auth_expired", "not 'rejected what was entered'");
  assert.strictEqual(kind("Session expired. Please try again."), "auth_expired");
  assert.strictEqual(kind("Password must be at least 8 characters"), "validation");
});

test("detectFault: a decision popup is never a fault, and neither is a fork step or a pending native dialog", async () => {
  const fault = { offline: true, alerts: ["Session expired"], invalid: [] };
  const decision = { title: "Upload options", text: "", controls: [{ name: "Replace" }, { name: "Keep both" }, { name: "Cancel" }] };
  assert.strictEqual(await detectFault(CTX, mockPage({ dialog: decision, fault }), { type: "click" }, { mayHaveActed: true, sinceMs: 0 }), null);
  assert.strictEqual(await detectFault(CTX, mockPage({ fault }), { type: "outcome_fork" }, { mayHaveActed: true, sinceMs: 0 }), null);
  assert.strictEqual(await detectFault({ dialogQueue: [{}] }, mockPage({ fault }), { type: "click" }, { mayHaveActed: true, sinceMs: 0 }), null);
});

test("detectFault: a 403 the page returned after the step started is a fault", async () => {
  const page = mockPage();
  const since = Date.now();
  pageStatus.note(page, { status: 403, nav: true, at: since + 5 });
  assert.strictEqual((await detectFault(CTX, page, { type: "navigate" }, { mayHaveActed: false, sinceMs: since })).kind, "no_permission");
  assert.strictEqual(await detectFault(CTX, page, { type: "navigate" }, { mayHaveActed: false, sinceMs: since + 60_000 }), null);
});

// ─── end to end through runPlan ────────────────────────────────────────────────────────────

test("runPlan: a navigation that ends in a 403 stops the run as a typed fault, skipping recovery", async () => {
  const events = [];
  const page = mockPage();
  page.goto = async () => {
    pageStatus.note(page, { status: 403, nav: true, at: Date.now() });
    throw new Error("net::ERR_HTTP_RESPONSE_CODE_FAILURE");
  };
  const tracker = { emit: (code, data) => events.push([code, data]) };
  await assert.rejects(
    runPlan(page, [{ type: "navigate", url: "https://app.test/secret" }], {}, 0, "slug-fault", { tracker }),
    (err) => {
      assert.strictEqual(err.fault, true);
      assert.strictEqual(err.faultKind, "no_permission");
      assert.strictEqual(err.failedAt, 0);
      assert.match(err.message, /don't have access/);
      return true;
    },
  );
  assert.ok(events.some(([c, d]) => c === "step_fail" && d.fc === "fault_no_permission"));
  assert.ok(!events.some(([c]) => c === "repair_event"), "no recovery was attempted");
});

// ─── WF-6: an alert nobody answers, and a dropped connection ───────────────────────────────

const { alertFault } = require("../../app/proof/fault_classify");

function fakeDialog(type, message) {
  const d = { type: () => type, message: () => message, accepted: 0 };
  d.accept = async () => { d.accepted++; };
  return d;
}

test("alertFault types an alert by its words and always quotes it", () => {
  const f = alertFault("Session expired. Please try again.");
  assert.strictEqual(f.kind, "auth_expired");
  assert.strictEqual(faultMessage(f), 'Your sign-in to the app ended: "Session expired. Please try again."');
  const g = alertFault("Hello there");
  assert.strictEqual(g.kind, "alert");
  assert.strictEqual(faultMessage(g), 'The app showed a message: "Hello there"');
  assert.strictEqual(faultMessage(alertFault("")), "The app showed a message (it had no text)");
});

test("a dropped connection on a data-changing request is a network fault; a cancelled or blocked one is not", () => {
  for (const why of ["net::ERR_EMPTY_RESPONSE", "net::ERR_CONNECTION_RESET", "net::ERR_INTERNET_DISCONNECTED"]) {
    const f = classifyFault({ dropped: why });
    assert.strictEqual(f.kind, "network", why);
    assert.strictEqual(faultMessage(f), "The app could not be reached (the connection dropped before the app answered)");
  }
  for (const why of ["net::ERR_ABORTED", "net::ERR_BLOCKED_BY_CLIENT", "net::ERR_FAILED", "status 422"]) {
    assert.strictEqual(classifyFault({ dropped: why }), null, why);
  }
});

test("detectFault: an alert no step answers is a fault, closed and taken off the queue; one the next step answers is not", async () => {
  const alert = fakeDialog("alert", "Session expired. Please try again.");
  const ctx = { dialogQueue: [alert] };
  assert.strictEqual(await detectFault(ctx, mockPage(), { type: "click" }, { mayHaveActed: true, sinceMs: 0, nextStep: { type: "dialog_accept" } }), null);
  assert.strictEqual(ctx.dialogQueue.length, 1, "the next step's dialog is left for it");
  const f = await detectFault(ctx, mockPage(), { type: "click" }, { mayHaveActed: true, sinceMs: 0, nextStep: { type: "click" } });
  assert.strictEqual(f.kind, "auth_expired");
  assert.strictEqual(ctx.dialogQueue.length, 0);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(alert.accepted, 1, "an alert's only button closes it");
});

test("detectFault: a confirm() is a question, never closed or typed as a fault here", async () => {
  const confirm = fakeDialog("confirm", "Delete this?");
  const ctx = { dialogQueue: [confirm] };
  assert.strictEqual(await detectFault(ctx, mockPage(), { type: "click" }, { mayHaveActed: true, sinceMs: 0 }), null);
  assert.strictEqual(confirm.accepted, 0);
});

test("detectFault: a data-changing request whose connection dropped during the step is a network fault", async () => {
  const notebook = { mutationFailure: () => ({ at: Date.now(), key: "POST /api/greet", why: "net::ERR_EMPTY_RESPONSE" }) };
  const f = await detectFault(CTX, mockPage(), { type: "click" }, { mayHaveActed: true, sinceMs: 0, notebook });
  assert.strictEqual(f.kind, "network");
  assert.strictEqual(f.source, "connection");
});

// ── wallAfter: the look after the plan's last step (LFB-017, LFB-018) ───────

const { wallAfter } = require("../../app/proof/fault_classify");
const clean = { alerts: [], invalid: [], fields: [], invalidCount: 0, passwordBox: false, heading: "Reports" };
const now = (extra) => ({ ...clean, ...extra });

test("wallAfter: a new refusal beside a newly invalid field, a duplicate, and a sign-in page are all stops", () => {
  const refused = wallAfter(clean, now({ alerts: ["Client name is not registered."], invalidCount: 1 }));
  assert.deepStrictEqual([refused.kind, refused.evidence], ["validation", "Client name is not registered."]);
  assert.strictEqual(wallAfter(clean, now({ alerts: ["A record with this name already exists."] })).kind, "duplicate");
  assert.strictEqual(wallAfter(clean, now({ passwordBox: true, heading: "Your session has expired" })).kind, "auth_expired");
  assert.strictEqual(wallAfter(clean, now({ passwordBox: true }), { signInPath: true }).kind, "auth_expired");
  assert.strictEqual(wallAfter(null, now({ alerts: ["Access denied"] })).kind, "no_permission");
});

test("wallAfter near-misses: ordinary pages after a good step", () => {
  const said = now({ alerts: ["Client name is not registered."], invalidCount: 1 });
  assert.strictEqual(wallAfter(said, said), null, "already there before the action");
  assert.strictEqual(wallAfter(clean, now({ alerts: ["No results found"] })), null);
  assert.strictEqual(wallAfter(clean, now({ alerts: ["Saved successfully"] })), null);
  assert.strictEqual(wallAfter(clean, now({ passwordBox: true, heading: "Change password" })), null);
  assert.strictEqual(wallAfter(now({ passwordBox: true }), now({ passwordBox: true }), { signInPath: true }), null);
  assert.strictEqual(wallAfter(clean, now({ passwordBox: true }), { signInPath: true, landedAsRecorded: true }), null);
  assert.strictEqual(wallAfter(clean, now({ passwordBox: true }), { signInPath: true, signsOut: true }), null);
  assert.strictEqual(wallAfter(clean, now({ alerts: ["You have been logged out"] }), { signsOut: true }), null);
});

test("a run whose last step lands on a new refusal stops with the app's words", async () => {
  const { EventEmitter } = require("node:events");
  const pageScripts = require("../../app/page_scripts");
  const { runPlan } = require("../../app/run");
  const run = async (after) => {
    let pressed = false;
    const page = Object.assign(new EventEmitter(), {
      url: () => "https://app.test/form", title: async () => "Form", mainFrame: () => "main", context: () => ({ on: () => {} }),
      frames: () => [page], waitForLoadState: async () => {}, waitForTimeout: async () => {}, screenshot: async () => Buffer.from(""),
      keyboard: { press: async () => { pressed = true; } },
      evaluate: async (script) => {
        if (script === pageScripts.faultProbe) return pressed ? after : clean;
        if (script === pageScripts.completionProbe) return { busyCount: 0, regions: pressed ? ["Saved"] : [] };
        return null;
      },
    });
    return runPlan(page, [{ type: "keyboard_shortcut", value: "Enter", intent: "Show report" }], {}, 0, "wall-after",
      { tracker: { emit: () => {} } });
  };
  await assert.rejects(run(now({ alerts: ["Client name is not registered."], invalidCount: 1 })),
    (e) => /rejected what was entered/.test(e.message) && e.completionGate === true);
  await run(clean);
});

// ─── A refusal by a box holding a value this run typed (the app greys Create out, so the step never acts) ──────

const REFUSAL = "This email address already belongs to a contact in your database.";

test("detectFault: a frame-only refusal tied to a typed box counts even when the step never acted", async () => {
  const clean = { offline: false, alerts: [], invalid: [], mine: [], near: [], fields: [] };
  const own = { ...clean, mine: [REFUSAL], fields: [{ field: "Email", text: REFUSAL }] };
  const framed = (inner) => ({ ...mockPage({ fault: clean }), frames: () => [mockPage({ fault: clean }), mockPage({ fault: inner })] });
  const opts = { mayHaveActed: false, sinceMs: 0, inputs: { email: "a@b.com" } };
  const f = await detectFault(CTX, framed(own), { type: "click" }, opts);
  assert.deepStrictEqual([f.kind, f.field], ["duplicate", "Email"]);
  assert.strictEqual(await detectFault(CTX, framed({ ...clean, alerts: [REFUSAL] }), { type: "click" }, opts), null);
});

test("classifyFault: a `mine` refusal in any language is a rejected form; a `near` line only by its words", () => {
  assert.strictEqual(classifyFault({ mine: ["Cette adresse est déjà utilisée."] }).kind, "validation");
  assert.strictEqual(classifyFault({ near: [REFUSAL] }).kind, "duplicate");
  assert.strictEqual(classifyFault({ near: ["Email", "Customer not found"] }), null);
  assert.strictEqual(classifyFault({ near: ["PAN", "Must be 10 characters"] }), null);
  assert.strictEqual(classifyFault({ near: ["Email", "Please enter a work email"] }), null);
});

// The probe in a real browser: the form sits in an iframe named four ways, with no aria markup on the message.
test("a refusal inside an iframe is read from the box this run typed into", async () => {
  const { chromium } = require("playwright");
  const { rootCandidates } = require("../../app/resolution");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const inner = `<form><div><label for='e'>Email</label><div><input id='e' value='WF5@gmail.com'></div>`
      + `<div style='color:red'>${REFUSAL}</div></div><div><label for='n'>First name</label><input id='n' value='WF5'></div>`
      + `<input type='password' value='hunter2'><button disabled>Create</button></form>`;
    await page.setContent(`<div role='alert'>Saved draft</div><iframe data-test-id='a' data-selenium-test='b' id='c' title='d' srcdoc="${inner}"></iframe>`);
    await page.frameLocator("#c").locator("button").waitFor();

    const signals = ["[data-test-id=\"a\"]", "[data-selenium-test=\"b\"]", "[title=\"d\"]", "[id=\"c\"]"].map((s) => ({ selector: `iframe${s}` }));
    const roots = await rootCandidates(page, { identity_bundle: { frame_chain: [{ signals }] } }, {});
    assert.strictEqual(roots.length, 1, "four names of one iframe are one root");

    const step = { type: "click" };
    const found = await detectFault({ dialogQueue: [] }, page, step, { mayHaveActed: false, sinceMs: 0, inputs: { email: "WF5@gmail.com", first_name: "WF5" } });
    assert.deepStrictEqual([found.kind, found.field, found.evidence], ["duplicate", "Email", REFUSAL]);
    assert.strictEqual(await detectFault({ dialogQueue: [] }, page, step, { mayHaveActed: false, sinceMs: 0, inputs: { email: "other@x.com" } }), null);
  } finally {
    await browser.close();
  }
});
