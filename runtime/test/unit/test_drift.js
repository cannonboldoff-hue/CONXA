"use strict";

const test = require("node:test");
const assert = require("node:assert");

const {
  detectPreExecDrift,
  assessDrift,
  bestLandmarkScore,
} = require("../../app/page/drift");

// ── bestLandmarkScore (pure) ────────────────────────────────────────────────

test("bestLandmarkScore: matching descriptor scores high", () => {
  const lm = { intent: "click submit", data_testid: "submit", inner_text: "Submit" };
  const descriptors = [{ testid: "submit", name: "Submit", text: "Submit" }];
  assert.ok(bestLandmarkScore(lm, descriptors) >= 0.9);
});

test("bestLandmarkScore: no candidates scores zero", () => {
  const lm = { intent: "click submit", data_testid: "submit", inner_text: "Submit" };
  assert.strictEqual(bestLandmarkScore(lm, []), 0);
});

test("bestLandmarkScore: contradicting testid scores low", () => {
  const lm = { data_testid: "submit", inner_text: "Submit" };
  const descriptors = [{ testid: "cancel", name: "Cancel", text: "Cancel" }];
  assert.ok(bestLandmarkScore(lm, descriptors) < 0.5);
});

// ── assessDrift (pure aggregation) ──────────────────────────────────────────

test("assessDrift: all landmarks present → no drift", () => {
  const landmarks = [{ intent: "a" }, { intent: "b" }, { intent: "c" }];
  const r = assessDrift(landmarks, [0.9, 0.8, 1.0]);
  assert.strictEqual(r.drift, false);
  assert.strictEqual(r.missing, 0);
});

test("assessDrift: majority missing → drift", () => {
  const landmarks = [{ intent: "a" }, { intent: "b" }, { intent: "c" }];
  const r = assessDrift(landmarks, [0.9, 0.1, 0.0]);
  assert.strictEqual(r.drift, true);
  assert.strictEqual(r.missing, 2);
  assert.deepStrictEqual(r.missingIntents, ["b", "c"]);
});

test("assessDrift: exactly at ratio threshold trips drift once at least two landmarks are missing", () => {
  const landmarks = [{ intent: "a" }, { intent: "b" }, { intent: "c" }, { intent: "d" }];
  const r = assessDrift(landmarks, [0.9, 0.8, 0.1, 0.1]); // 2/4 == 0.5 threshold
  assert.strictEqual(r.drift, true);
});

test("assessDrift: a single missing landmark is never drift, however few landmarks there are", () => {
  assert.strictEqual(assessDrift([{ intent: "a" }, { intent: "b" }], [0.9, 0.1]).drift, false);
  assert.strictEqual(assessDrift([{ intent: "a" }], [0.0]).drift, false);
});

test("assessDrift: empty landmarks → no drift", () => {
  const r = assessDrift([], []);
  assert.strictEqual(r.drift, false);
  assert.strictEqual(r.total, 0);
});

// ── detectPreExecDrift (page-driven, with a fake page) ──────────────────────

// Fake Playwright page whose locators yield preset descriptors. Each descriptor
// is returned directly from item.evaluate() (bypassing the real browser extractor).
function fakePage(byLocator, byText, byRole) {
  const handles = (arr) => (arr || []).map((d) => ({ evaluate: async () => d }));
  return {
    url: () => "https://example.test/app",
    locator: (sel) => ({ all: async () => handles(byLocator[sel]) }),
    getByText: (txt) => ({ all: async () => handles((byText || {})[txt]) }),
    getByRole: (role) => ({ all: async () => handles((byRole || {})[role]) }),
  };
}

test("detectPreExecDrift: landmarks present → no drift", async () => {
  const fp = {
    landmarks: [
      { intent: "open menu", data_testid: "menu", inner_text: "Menu" },
      { intent: "click submit", data_testid: "submit", inner_text: "Submit" },
    ],
    landmark_count: 2,
  };
  const page = fakePage(
    {
      '[data-testid="menu"], [data-test-id="menu"]': [{ testid: "menu", name: "Menu", text: "Menu" }],
      '[data-testid="submit"], [data-test-id="submit"]': [{ testid: "submit", name: "Submit", text: "Submit" }],
    },
    {},
  );
  const r = await detectPreExecDrift(page, fp);
  assert.strictEqual(r.drift, false);
  assert.strictEqual(r.missing, 0);
});

test("detectPreExecDrift: landmarks vanished → drift", async () => {
  const fp = {
    landmarks: [
      { intent: "open menu", data_testid: "menu", inner_text: "Menu" },
      { intent: "click submit", data_testid: "submit", inner_text: "Submit" },
    ],
    landmark_count: 2,
  };
  // Redesigned page: none of the recorded testids or texts resolve.
  const page = fakePage({}, {});
  const r = await detectPreExecDrift(page, fp);
  assert.strictEqual(r.drift, true);
  assert.strictEqual(r.missing, 2);
  assert.strictEqual(r.total, 2);
});

test("detectPreExecDrift: no landmarks → no drift, no throw", async () => {
  const r = await detectPreExecDrift(fakePage({}, {}), { landmarks: [] });
  assert.strictEqual(r.drift, false);
});

test("detectPreExecDrift: falls back to text when testid missing", async () => {
  const fp = {
    landmarks: [{ intent: "click cta", inner_text: "Get started" }],
    landmark_count: 1,
  };
  const page = fakePage({}, { "Get started": [{ name: "Get started", text: "Get started" }] });
  const r = await detectPreExecDrift(page, fp);
  assert.strictEqual(r.drift, false);
});

test("detectPreExecDrift: primary_selector role= string resolves via getByRole, not exact-match locator()", async () => {
  // primary_selector carries signal_to_display()'s unprefixed "role=…[name=\"…\"]" form.
  // Landmark gathering must route it through toLocator (tolerant getByRole), not
  // page.locator() directly — which would apply Playwright's exact-match role engine and
  // never find an element whose live accessible name has extra text (e.g. a keyboard-
  // accelerator hint) beyond what was compiled.
  const fp = {
    landmarks: [{
      intent: "open file upload",
      primary_selector: 'role=menuitem[name="File upload"]',
      inner_text: "File upload",
    }],
    landmark_count: 1,
  };
  const page = fakePage(
    {}, // no plain-locator match — proves it did NOT fall through to page.locator()
    {},
    { menuitem: [{ role: "menuitem", name: "File upload", text: "File upload" }] },
  );
  const r = await detectPreExecDrift(page, fp);
  assert.strictEqual(r.drift, false);
  assert.strictEqual(r.missing, 0);
});

// ── BUILD-116 (1): a caption tied to its box is a landmark, kept in its own key so older runtimes ignore it ──

const labelPage = (labels) => ({
  ...fakePage({}),
  getByLabel: (text) => ({ count: async () => labels.filter((l) => l.toLowerCase().includes(text.toLowerCase())).length }),
});
const labelled = { landmarks: [], label_landmarks: [{ label_text: "First Name", tag: "input" }, { label_text: "Last Name", tag: "input" }] };

test("detectPreExecDrift: captioned boxes still there → no drift", async () => {
  const r = await detectPreExecDrift(labelPage(["First Name *", "Last Name"]), labelled);
  assert.deepStrictEqual([r.total, r.missing, r.drift], [2, 0, false]);
});

test("detectPreExecDrift: captioned boxes gone → drift", async () => {
  const r = await detectPreExecDrift(labelPage(["Search"]), labelled);
  assert.deepStrictEqual([r.total, r.missing, r.drift], [2, 2, true]);
});

// ── the gate's place in a run (LFB-028) ─────────────────────────────────────

test("a plan that opens its own start page is checked after that step, not on the blank tab", async () => {
  const { runPlan } = require("../../app/run");
  const fp = { landmarks: [{ intent: "a", data_testid: "a", inner_text: "Alpha" }, { intent: "b", data_testid: "b", inner_text: "Beta" }] };
  const both = [{ testid: "a", name: "Alpha", text: "Alpha" }, { testid: "b", name: "Beta", text: "Beta" }];
  const run = async (shownAfterOpening) => {
    let url = "about:blank";
    const shown = () => (url === "about:blank" ? [] : shownAfterOpening).map((d) => ({ evaluate: async () => d }));
    const page = Object.assign(new (require("node:events").EventEmitter)(), {
      url: () => url, title: async () => "", mainFrame: () => "main", context: () => ({ on: () => {} }), frames: () => [],
      goto: async (to) => { url = to; }, waitForLoadState: async () => {}, waitForTimeout: async () => {},
      waitForURL: async () => {}, screenshot: async () => Buffer.from(""), evaluate: async () => null,
      locator: () => ({ all: async () => shown(), count: async () => 0 }),
      getByText: () => ({ all: async () => shown() }), getByRole: () => ({ all: async () => shown() }),
    });
    const events = [];
    const result = await runPlan(page, [{ type: "navigate", url: "https://example.test/app" }], {}, 0, "drift-order",
      { structuralFingerprint: fp, tracker: { emit: (c) => events.push(c) } });
    return { events, warnings: (result && result.warnings) || [] };
  };
  const fine = await run(both);
  assert.ok(!fine.events.includes("drift_detected"));
  assert.ok(!fine.warnings.some((w) => /redesigned/.test(w)));
  const gone = await run([]);
  assert.ok(gone.events.includes("drift_detected"), "a page really missing both landmarks is still reported");
  // EZ-39: a run that went smoothly is not told the app may have changed.
  assert.ok(!gone.warnings.some((w) => /redesigned/.test(w)));
});

test("a run that fails still carries the redesign note (EZ-39)", async () => {
  const { runPlan } = require("../../app/run");
  const fp = { landmarks: [{ intent: "a", data_testid: "a", inner_text: "Alpha" }, { intent: "b", data_testid: "b", inner_text: "Beta" }] };
  const none = () => [];
  const page = Object.assign(new (require("node:events").EventEmitter)(), {
    url: () => "https://example.test/app", title: async () => "", mainFrame: () => "main", context: () => ({ on: () => {} }), frames: () => [],
    goto: async () => { throw new Error("net::ERR_CONNECTION_REFUSED"); }, waitForLoadState: async () => {}, waitForTimeout: async () => {},
    waitForURL: async () => {}, screenshot: async () => Buffer.from(""), evaluate: async () => null,
    locator: () => ({ all: async () => none(), count: async () => 0 }),
    getByText: () => ({ all: async () => none() }), getByRole: () => ({ all: async () => none() }),
  });
  await assert.rejects(
    () => runPlan(page, [{ type: "click", intent: "x" }], {}, 0, "drift-fail", { structuralFingerprint: fp, tracker: { emit: () => {} } }),
    (e) => Array.isArray(e.warnings) && e.warnings.some((w) => /redesigned/.test(w)),
  );
});

test("a page that shows its landmarks only a moment later is not called redesigned (EZ-39)", async () => {
  const { runPlan } = require("../../app/run");
  const fp = { landmarks: [{ intent: "a", data_testid: "a", inner_text: "Alpha" }, { intent: "b", data_testid: "b", inner_text: "Beta" }] };
  const both = [{ testid: "a", name: "Alpha", text: "Alpha" }, { testid: "b", name: "Beta", text: "Beta" }];
  let loaded = false, url = "about:blank";
  const shown = () => (loaded ? both : []).map((d) => ({ evaluate: async () => d }));
  const page = Object.assign(new (require("node:events").EventEmitter)(), {
    url: () => url, title: async () => "", mainFrame: () => "main", context: () => ({ on: () => {} }), frames: () => [],
    goto: async (to) => { url = to; }, waitForLoadState: async () => {}, waitForTimeout: async () => { loaded = true; },
    waitForURL: async () => {}, screenshot: async () => Buffer.from(""), evaluate: async () => null,
    locator: () => ({ all: async () => shown(), count: async () => 0 }),
    getByText: () => ({ all: async () => shown() }), getByRole: () => ({ all: async () => shown() }),
  });
  const events = [];
  await runPlan(page, [{ type: "navigate", url: "https://example.test/app" }], {}, 0, "drift-late",
    { structuralFingerprint: fp, tracker: { emit: (c) => events.push(c) } });
  assert.ok(!events.includes("drift_detected"));
});

test("detectPreExecDrift: a dialog covering the page is not a redesign (EZ-47)", async () => {
  const fp = { landmarks: [
    { intent: "open menu", data_testid: "menu", inner_text: "Menu" },
    { intent: "click submit", data_testid: "submit", inner_text: "Submit" },
  ] };
  const withDialog = (dialog) => ({ ...fakePage({}, {}), evaluate: async () => dialog });
  const covered = await detectPreExecDrift(withDialog({ title: "Delete?", blocks: true }), fp);
  assert.strictEqual(covered.drift, false);
  assert.strictEqual(covered.covered, true);
  assert.strictEqual((await detectPreExecDrift(withDialog({ title: "Tray", blocks: null }), fp)).drift, false);
  // a dialog the page can be reached around, or no dialog at all, still counts as drift
  assert.strictEqual((await detectPreExecDrift(withDialog({ title: "Toast", blocks: false }), fp)).drift, true);
  assert.strictEqual((await detectPreExecDrift(withDialog(null), fp)).drift, true);
});
