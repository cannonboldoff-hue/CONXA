"use strict";

// Outcome forks: fork.js (pure state matching + policy) and run/fork_step.js::runForkStep (observe the page,
// apply the policy, run the chosen option through the real executeOneStep). Option steps here are
// plain `navigate` steps: the mock page records which URL it was sent to, which tells us exactly
// which option ran without simulating the click/GATE chain (test_for_each.js uses the same idea).

const test = require("node:test");
const assert = require("node:assert");

const fork = require("../../app/popups/fork");
const { runPlan } = require("../../app/run");

const idleContext = { on: () => {} };

// ─── fixtures ──────────────────────────────────────────────────────────────────────────────

const EXISTS_PROBE = {
  title: "Upload options",
  text: "report.pdf already exists in this location.",
  controls: [
    { name: "Replace", text: "Replace" },
    { name: "Keep both", text: "Keep both" },
    { name: "Cancel", text: "Cancel" },
  ],
};

function nav(url, extra = {}) { return { type: "navigate", url, ...extra }; }

function existsState(policy, extra = {}) {
  return {
    id: "exists",
    kind: "dialog",
    signature: { title: "Upload options", button_labels: ["Replace", "Keep both", "Cancel"], message_tokens: ["already", "exists", "location"] },
    options: [
      { id: "replace", label: "Replace", role: "consequential", steps: [nav("https://x.test/replace")] },
      { id: "keep_both", label: "Keep both", role: "neutral", steps: [nav("https://x.test/keep")] },
      { id: "cancel", label: "Cancel", role: "dismiss", steps: [nav("https://x.test/cancel")] },
    ],
    policy,
    ...extra,
  };
}

function forkStep(states, extra = {}) {
  return { type: "outcome_fork", timeout_ms: 1500, unknown_policy: "continue", states, ...extra };
}

// `probe` is what dialogProbe sees; any navigation (an option running) closes it unless
// `stayOpen`. gotos records where the run went.
// `afterProbe` is what is on screen once an option has run (a tray the app opened in answer).
function mockPage({ probe = null, stayOpen = false, gotoThrows = false, afterProbe = null } = {}) {
  const page = {
    gotos: [],
    probe,
    waitForLoadState: async () => {},
    context: () => idleContext,
    url: () => "https://x.test",
    evaluate: async () => page.probe,
    goto: async (url) => {
      if (gotoThrows) throw new Error("net::ERR_FAILED");
      page.gotos.push(url);
      if (!stayOpen) page.probe = afterProbe;
    },
  };
  return page;
}

function recordingTracker() {
  const events = [];
  return { events, emit: (e, f) => events.push({ e, ...f }) };
}

async function run(page, steps, inputs = {}, opts = {}) {
  const tracker = recordingTracker();
  const result = await runPlan(page, steps, inputs, 0, "fork-test", { tracker, ...opts });
  return { result, tracker };
}

const rejectsWith = (re) => (err) => { assert.match(String(err.message), re); return true; };

// ─── fork.js: matchState ───────────────────────────────────────────────────────────────────

test("matchState: no dialog open means the clean state", () => {
  assert.deepStrictEqual(fork.matchState(null, [existsState({ mode: "stop" })]), { kind: "clean" });
});

test("matchState: recognises the dialog by title and button labels, ignoring the file name in the message", () => {
  const state = existsState({ mode: "stop" });
  const probe = { ...EXISTS_PROBE, text: "q3-forecast.xlsx already exists in this location." };
  const seen = fork.matchState(probe, [state]);
  assert.strictEqual(seen.kind, "state");
  assert.strictEqual(seen.state.id, "exists");
});

test("matchState: a file name or number in the TITLE does not make a recorded popup unknown", () => {
  const state = existsState({ mode: "stop" });
  state.signature.title = "Replace ?"; // what the compiler stores: quoted text and digits already removed
  const probe = { ...EXISTS_PROBE, title: "Replace “q3-forecast.xlsx”? (2 items)" };
  assert.strictEqual(fork.matchState(probe, [state]).kind, "state");
  // An older pack stored the raw recorded title: it matches too.
  state.signature.title = "Replace 'report.pdf'?";
  assert.strictEqual(fork.matchState(probe, [state]).kind, "state");
});

test("quoted names are stripped whatever quotes wrap them, and a contraction is not a quote", () => {
  assert.strictEqual(fork.valueFreeTitle("Replace “report.pdf”?"), "Replace ?");
  assert.strictEqual(fork.valueFreeTitle("Replace ‘report.pdf’?"), "Replace ?");
  assert.strictEqual(fork.valueFreeTitle("Replace 'report.pdf'?"), "Replace ?");
  assert.strictEqual(fork.valueFreeTitle("Don't replace it, you can't undo that"), "Don't replace it, you can't undo that");
  assert.deepStrictEqual(fork.messageTokens("“q3-forecast” already exists"), fork.messageTokens("“other” already exists"));
  assert.ok(!fork.messageTokens("“q3-forecast” already exists").includes("forecast"));
});

test("valueFreeTitle: strips quoted text and digits only", () => {
  assert.strictEqual(fork.valueFreeTitle("Replace 'report.pdf'?"), "Replace ?");
  assert.strictEqual(fork.valueFreeTitle("Delete 12 files"), "Delete files");
  assert.strictEqual(fork.valueFreeTitle("Discard changes?"), "Discard changes?");
  assert.strictEqual(fork.valueFreeTitle(null), "");
});

test("matchState: a missing button means unknown, not a loose match", () => {
  const probe = { ...EXISTS_PROBE, controls: [{ name: "Replace" }, { name: "Cancel" }] };
  assert.strictEqual(fork.matchState(probe, [existsState({ mode: "stop" })]).kind, "unknown");
});

test("matchState: a different title with the same buttons is unknown", () => {
  const probe = { ...EXISTS_PROBE, title: "Discard changes?" };
  assert.strictEqual(fork.matchState(probe, [existsState({ mode: "stop" })]).kind, "unknown");
});

test("matchState: the exact button set beats a contained subset", () => {
  const small = { id: "small", signature: { title: "Upload options", button_labels: ["Replace", "Cancel"] }, options: [], policy: { mode: "stop" } };
  const full = existsState({ mode: "stop" });
  const seen = fork.matchState(EXISTS_PROBE, [small, full]);
  assert.strictEqual(seen.state.id, "exists");
});

test("matchState: two equally good states are unknown, never first-wins", () => {
  const a = existsState({ mode: "stop" }, { id: "a" });
  const b = existsState({ mode: "stop" }, { id: "b" });
  assert.strictEqual(fork.matchState(EXISTS_PROBE, [a, b]).kind, "unknown");
});

// ─── fork.js: decide ───────────────────────────────────────────────────────────────────────

test("decide: auto runs a neutral option", () => {
  const d = fork.decide(existsState({ mode: "auto", option_id: "keep_both" }), {});
  assert.strictEqual(d.do, "run");
  assert.strictEqual(d.option.id, "keep_both");
});

test("decide: auto on a consequential option without author approval stops (never runs, never asks)", () => {
  const d = fork.decide(existsState({ mode: "auto", option_id: "replace" }), {});
  assert.strictEqual(d.do, "stop");
  assert.match(d.message, /chat/);
});

test("decide: auto on a consequential option runs once the author approved it", () => {
  const d = fork.decide(existsState({ mode: "auto", option_id: "replace", author_approved: true }), {});
  assert.strictEqual(d.do, "run");
});

test("decide: by_input maps the caller's value to an option, loosely on case", () => {
  const state = existsState({ mode: "by_input", input: "on_duplicate" });
  const d = fork.decide(state, { on_duplicate: "KEEP BOTH" });
  assert.strictEqual(d.option.id, "keep_both");
  assert.strictEqual(d.source, "input");
});

test("decide: by_input with an unknown value is a bad-input error listing the valid choices", () => {
  const state = existsState({ mode: "by_input", input: "on_duplicate" });
  assert.throws(() => fork.decide(state, { on_duplicate: "yolo" }), (e) => e.badInput && /Keep both/.test(e.message));
});

test("decide: by_input asks a person only when the author chose it (reviewed)", () => {
  const state = existsState({ mode: "by_input", input: "on_duplicate", reviewed: true });
  assert.strictEqual(fork.decide(state, {}).do, "pause");
  assert.strictEqual(fork.decide(state, { on_duplicate: "ask" }).do, "pause");
});

test("decide: a compiler-written ask_human (not reviewed) stops instead of pausing", () => {
  assert.strictEqual(fork.decide(existsState({ mode: "ask_human" }), {}).do, "stop");
  assert.strictEqual(fork.decide(existsState({ mode: "by_input", input: "x" }), {}).do, "stop");
});

test("decide: continue mode leaves the popup alone", () => {
  assert.deepStrictEqual(fork.decide(existsState({ mode: "continue" }), {}), { do: "continue" });
});

test("decide: a pause degrades to a stop inside a loop, where a person can't be asked", () => {
  const d = fork.decide(existsState({ mode: "ask_human", reviewed: true }), {}, { loopDepth: 1 });
  assert.strictEqual(d.do, "stop");
});

test("decide: stop mode carries its message", () => {
  const d = fork.decide(existsState({ mode: "stop", message: "Duplicate file" }), {});
  assert.deepStrictEqual(d, { do: "stop", message: "Duplicate file" });
});

test("decideUnknown: carries on by default (also for an older compile's ask_human) and stops when told", () => {
  assert.strictEqual(fork.decideUnknown({}, EXISTS_PROBE).do, "continue");
  assert.strictEqual(fork.decideUnknown({ unknown_policy: "continue" }, EXISTS_PROBE).do, "continue");
  assert.strictEqual(fork.decideUnknown({ unknown_policy: "ask_human" }, EXISTS_PROBE).do, "continue");
  assert.strictEqual(fork.decideUnknown({ unknown_policy: "stop" }, EXISTS_PROBE).do, "stop");
});

// The shared definition of a decision surface; conxa-cloud/tests/test_outcome_fork.py runs the same
// file against the compiler's classify_dialog, so the two cannot drift apart.
test("isDecisionDialog agrees with the shared decision-surface cases", () => {
  const { cases } = require("../fixtures/decision_surface_cases.json");
  for (const c of cases) {
    const probe = {
      title: c.title,
      text: c.message,
      controls: c.buttons.map((name) => ({ name, text: name })),
      hasFields: !!c.has_fields,
      native: !!c.native,
      ...("blocks" in c ? { blocks: c.blocks } : {}),
    };
    assert.strictEqual(fork.isDecisionDialog(probe), c.decision, c.name);
    if ("stops_when_left_open" in c) assert.strictEqual(fork.isBlockingDecision(probe), c.stops_when_left_open, `${c.name}: stops`);
    assert.strictEqual(fork.classifySurface({ ...probe, live: !!c.live, progress: !!c.progress }), c.class, `${c.name}: class`);
  }
});

test("isIrreversibleLabel agrees with the shared label list", () => {
  const { irreversible_labels } = require("../fixtures/decision_surface_cases.json");
  for (const c of irreversible_labels) assert.strictEqual(fork.isIrreversibleLabel(c.label), c.irreversible, JSON.stringify(c.label));
});

test("classifySurface: nothing open is null; mostCautious picks the more cautious class and ignores unknowns", () => {
  assert.strictEqual(fork.classifySurface(null), null);
  assert.strictEqual(fork.mostCautious("obstruction", "decision_consequential", "notice"), "decision_consequential");
  assert.strictEqual(fork.mostCautious("decision_benign", "fault"), "fault");
  assert.strictEqual(fork.mostCautious("native", undefined), null);
});

test("clampTimeout keeps the wait between 1.5s and 8s", () => {
  assert.strictEqual(fork.clampTimeout(10), 1500);
  assert.strictEqual(fork.clampTimeout(99999), 8000);
  assert.strictEqual(fork.clampTimeout(undefined), fork.DEFAULT_TIMEOUT_MS);
});

// ─── runForkStep ───────────────────────────────────────────────────────────────────────────

test("clean path: no dialog appears, so no option runs and the run carries on", async () => {
  const page = mockPage({ probe: null });
  const { tracker } = await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })]), nav("https://x.test/next")]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/next"]);
  assert.ok(tracker.events.some((e) => e.e === "fork_clean"));
});

test("known dialog + auto policy: the chosen option runs and the dialog is confirmed closed", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  const { tracker } = await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })])]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/keep"]);
  const decided = tracker.events.find((e) => e.e === "fork_decided");
  assert.strictEqual(decided.opt, "keep_both");
  assert.strictEqual(decided.src, "policy");
});

// What the run checks after answering: that THIS popup is gone, not that the page has no dialog at all.
const UPLOAD_TRAY = { title: "1 upload complete", text: "report.pdf Show file location", controls: [{ name: "Minimize" }, { name: "Close" }, { name: "Show file location" }], blocks: false };

test("answered popup gone but the app opened a tray in answer: the choice stands", async () => {
  const page = mockPage({ probe: EXISTS_PROBE, afterProbe: UPLOAD_TRAY });
  const { result } = await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })])]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/keep"]);
  assert.deepStrictEqual(result.warnings, []);
});

test("the same popup still on screen after the answer fails the step and names the popup", async () => {
  const page = mockPage({ probe: EXISTS_PROBE, stayOpen: true });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })])]),
    (err) => {
      assert.match(String(err.message), /"Upload options" popup is still open after choosing "Keep both"/);
      // Whatever step fails, the error carries the page that step ran on (not a per-call-site opt-in).
      assert.strictEqual(err.failedPage, page);
      return true;
    },
  );
});

test("progress inside a popup answer is reported against the plan step that holds it", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  const seen = [];
  await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })]), nav("https://x.test/a")], {}, {
    onStep: (i, info) => seen.push({ i, path: info.path, type: info.step.type }),
  });
  assert.deepStrictEqual(seen.map((s) => s.path), [[0], [0, 0], [1]]);
  assert.strictEqual(seen[1].type, "navigate");
});

test("a different blocking popup after the answer is not this popup: the run goes on with a warning", async () => {
  const next = { title: "Share with others?", text: "", controls: [{ name: "Share" }, { name: "Not now" }], modal: true };
  const page = mockPage({ probe: EXISTS_PROBE, afterProbe: next });
  const { result } = await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })])]);
  assert.strictEqual(result.warnings.length, 1);
  assert.match(result.warnings[0], /another popup \("Share with others\?"\) appeared/);
});

test("stillShowing: same title+buttons is the popup, a tray or nothing is not", () => {
  const state = existsState({ mode: "auto", option_id: "keep_both" });
  assert.strictEqual(fork.stillShowing(state, EXISTS_PROBE), true);
  assert.strictEqual(fork.stillShowing(state, UPLOAD_TRAY), false);
  assert.strictEqual(fork.stillShowing(state, null), false);
  // A popup no state lists is identified by what was on screen before the click.
  const sig = fork.surfaceSignature(UPLOAD_TRAY);
  assert.strictEqual(fork.stillShowing(sig, UPLOAD_TRAY), true);
  assert.strictEqual(fork.stillShowing(sig, EXISTS_PROBE), false);
});

test("by_input: the caller's value picks the option", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  await run(page, [forkStep([existsState({ mode: "by_input", input: "on_duplicate" })])], { on_duplicate: "Replace" });
  assert.deepStrictEqual(page.gotos, ["https://x.test/replace"]);
});

test("by_input: a value that matches no option fails the run before anything is clicked", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "by_input", input: "on_duplicate" })])], { on_duplicate: "yolo" }),
    rejectsWith(/isn't a valid choice/),
  );
  assert.deepStrictEqual(page.gotos, []);
});

const pausesWith = (check) => (err) => {
  assert.strictEqual(err.forkPause, true, `expected a fork pause, got: ${err.message}`);
  check(err);
  return true;
};

test("consequential auto without approval stops the run and clicks nothing", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "auto", option_id: "replace" })])]),
    (err) => { assert.notStrictEqual(err.forkPause, true); assert.match(String(err.message), /chat/); return true; },
  );
  assert.deepStrictEqual(page.gotos, []);
});

test("a state that was never reviewed does not pause even if the compiler wrote ask_human", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "ask_human" })])]),
    (err) => { assert.notStrictEqual(err.forkPause, true); return true; },
  );
  assert.deepStrictEqual(page.gotos, []);
});

test("ask_human pauses with the state's own options and never chooses for the person", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "ask_human", reviewed: true })])]),
    pausesWith((err) => assert.strictEqual(err.info.unknown, false)),
  );
  assert.deepStrictEqual(page.gotos, []);
});

test("an unrecognised dialog is left alone and the run carries on as recorded", async () => {
  const page = mockPage({ probe: { title: "Discard changes?", text: "Unsaved.", controls: [{ name: "Discard" }, { name: "Keep editing" }] } });
  const { tracker } = await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })]), nav("https://x.test/next")]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/next"]);
  assert.strictEqual(tracker.events.find((e) => e.e === "fork_decided").mode, "continue");
});

test("a progress toast with no buttons never pauses the run", async () => {
  const page = mockPage({ probe: { title: "Uploading 1 item", text: "Uploading", controls: [], modal: false, live: true, progress: true } });
  const { tracker } = await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })]), nav("https://x.test/next")]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/next"]);
  assert.ok(!tracker.events.some((e) => e.e === "fork_paused"));
});

test("a surface that goes away on its own while being watched counts as clean", async () => {
  const page = mockPage({ probe: { title: "Uploading 1 item", text: "", controls: [] } });
  setTimeout(() => { page.probe = null; }, 300);
  const { tracker } = await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })]), nav("https://x.test/next")]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/next"]);
  assert.ok(tracker.events.some((e) => e.e === "fork_clean"));
});

test("unknown_policy stop still fails the run on a surface nobody taught it", async () => {
  const page = mockPage({ probe: { title: "Discard changes?", text: "", controls: [{ name: "Discard" }, { name: "Keep editing" }] } });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })], { unknown_policy: "stop" })]),
    rejectsWith(/Needs a decision/),
  );
});

test("an unrecognised dialog is left alone even when another state was set to ask a person", async () => {
  const page = mockPage({ probe: { title: "Discard changes?", text: "", controls: [{ name: "Discard" }, { name: "Keep editing" }] } });
  await run(page, [forkStep([existsState({ mode: "ask_human", reviewed: true })])]);
  assert.deepStrictEqual(page.gotos, []);
});

test("a person's answer runs that option on the re-observed dialog", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  const { tracker } = await run(page, [forkStep([existsState({ mode: "ask_human", reviewed: true })])], { __fork_choice_0: "keep_both" });
  assert.deepStrictEqual(page.gotos, ["https://x.test/keep"]);
  assert.strictEqual(tracker.events.find((e) => e.e === "fork_decided").src, "human");
});

test("a person's answer that is not one of the state's options fails closed", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "ask_human", reviewed: true })])], { __fork_choice_0: "nuke_everything" }),
    rejectsWith(/not one of the choices/),
  );
  assert.deepStrictEqual(page.gotos, []);
});

test("choosing stop ends the run without touching the page", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "ask_human", reviewed: true })])], { __fork_choice_0: "__stop__" }),
    rejectsWith(/Stopped at the popup/),
  );
  assert.deepStrictEqual(page.gotos, []);
});

test("if the person already dealt with the popup in the page, the run just carries on", async () => {
  const page = mockPage({ probe: null });
  const { tracker } = await run(page, [forkStep([existsState({ mode: "ask_human", reviewed: true })]), nav("https://x.test/next")], { __fork_choice_0: "keep_both" });
  assert.deepStrictEqual(page.gotos, ["https://x.test/next"]);
  assert.strictEqual(tracker.events.find((e) => e.e === "fork_decided").mode, "handled_in_page");
});

test("an unrecognised popup answered by label clicks that exact visible button", async () => {
  const clicked = [];
  const probe = { title: "Discard changes?", text: "Unsaved.", controls: [{ name: "Discard" }, { name: "Keep editing" }] };
  const page = mockPage({ probe });
  const dialogs = {
    last: () => ({ getByRole: (role, opts) => ({ first: () => ({ click: async () => { clicked.push([role, opts.name, opts.exact]); page.probe = null; } }) }) }),
  };
  page.locator = () => dialogs;
  await run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })])], { __fork_choice_0: "Keep editing" });
  assert.deepStrictEqual(clicked, [["button", "Keep editing", true]]);
});

test("an unrecognised popup answered with a label that is not on screen fails closed", async () => {
  const probe = { title: "Discard changes?", text: "", controls: [{ name: "Discard" }] };
  const page = mockPage({ probe });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "ask_human", reviewed: true })])], { __fork_choice_0: "Delete everything" }),
    rejectsWith(/no longer one of its buttons/),
  );
});

test("inside a loop a pause degrades to a stop (a person cannot be asked mid-iteration)", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  const loop = { type: "for_each", items: "files", as: "f", max_iterations: 2, steps: [forkStep([existsState({ mode: "ask_human", reviewed: true })])] };
  await assert.rejects(() => run(page, [loop], { files: "a,b" }), (err) => { assert.notStrictEqual(err.forkPause, true); return true; });
});

test("an option step that really fails fails the run (not swallowed like a best-effort branch)", async () => {
  const page = mockPage({ probe: EXISTS_PROBE, gotoThrows: true });
  await assert.rejects(() => run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })])]));
});

test("a dialog still open after the option ran fails the run", async () => {
  const page = mockPage({ probe: EXISTS_PROBE, stayOpen: true });
  await assert.rejects(
    () => run(page, [forkStep([existsState({ mode: "auto", option_id: "keep_both" })])]),
    rejectsWith(/still open/),
  );
});

test("native dialog: matched from the dialog queue and answered by the option's dialog step", async () => {
  const answered = [];
  const dialog = {
    type: () => "confirm",
    message: () => "Replace existing file?",
    accept: async () => { answered.push("accept"); queue.length = 0; },
    dismiss: async () => { answered.push("dismiss"); queue.length = 0; },
  };
  const queue = [dialog];
  const state = {
    id: "native",
    kind: "native_dialog",
    signature: { title: "confirm", button_labels: ["OK", "Cancel"] },
    options: [{ id: "cancel", label: "Cancel", role: "dismiss", steps: [{ type: "dialog_dismiss" }] }],
    policy: { mode: "auto", option_id: "cancel" },
  };
  const page = mockPage();
  await run(page, [forkStep([state])], {}, { dialogQueue: queue });
  assert.deepStrictEqual(answered, ["dismiss"]);
});

test("guard: a destructive option pauses at the fork's own index before it runs", async () => {
  const state = existsState({ mode: "auto", option_id: "replace", author_approved: true });
  state.options[0].steps = [nav("https://x.test/replace", { destructive: true })];
  const page = mockPage({ probe: EXISTS_PROBE });
  await assert.rejects(
    () => run(page, [forkStep([state])], {}, { guard: { pause: true, released: false } }),
    (err) => { assert.strictEqual(err.guardPause, true); assert.strictEqual(err.stepIndex, 0); return true; },
  );
  assert.deepStrictEqual(page.gotos, []);
});

test("an older runtime's unknown-step failure path is not used: outcome_fork is a known step type", async () => {
  const { executeStep } = require("../../app/run");
  await executeStep(mockPage(), { type: "outcome_fork", states: [] }, {});
});

// ─── fork_pause.js ─────────────────────────────────────────────────────────────────────────

const { validateForkAnswer, buildForkRequest } = require("../../app/popups/fork_pause");

test("validateForkAnswer accepts {choice} or a bare id, only from the offered list", () => {
  const ids = ["replace", "keep_both", "__stop__"];
  assert.strictEqual(validateForkAnswer({ choice: "keep_both" }, ids).choice, "keep_both");
  assert.strictEqual(validateForkAnswer("replace", ids).valid, true);
  assert.strictEqual(validateForkAnswer({ choice: "delete_all" }, ids).valid, false);
  assert.strictEqual(validateForkAnswer({}, ids).valid, false);
  assert.strictEqual(validateForkAnswer(null, ids).valid, false);
});

test("buildForkRequest tells the agent to ask the user and marks the pause as human-only", async () => {
  const info = {
    title: "Upload options", text: "report.pdf already exists.", reason: "consequential_unapproved", suggested: "replace", unknown: false,
    choices: [{ id: "replace", label: "Replace", role: "consequential" }, { id: "keep_both", label: "Keep both", role: "neutral" }, { id: "__stop__", label: "Stop the run", role: "stop" }],
  };
  const resp = await buildForkRequest({ url: () => "https://drive.test", screenshot: async () => null }, 3, info, {});
  const text = resp.content[0].text;
  assert.match(text, /ASK THE USER/);
  assert.match(text, /resume_from: 3/);
  assert.match(text, /replace: Replace \(changes or removes data\)/);
  const meta = resp._meta["conxa/fork"];
  assert.strictEqual(meta.requires_human, true);
  assert.strictEqual(meta.step_index, 3);
  assert.deepStrictEqual(meta.choices.map((c) => c.id), ["replace", "keep_both", "__stop__"]);
});

// ─── option tails (EXEC-49 G4): where the workflow goes after an option ─────────────────────────

function withThen(then) {
  const state = existsState({ mode: "auto", option_id: "keep_both", author_approved: true });
  state.options.find((o) => o.id === "keep_both").then = then;
  return state;
}

test("then: stop runs the option, closes the popup, then ends the run without running anything after it", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  await assert.rejects(
    () => run(page, [forkStep([withThen("stop")]), nav("https://x.test/next")]),
    (err) => err.forkDecisionNeeded === true && /does not cover that path/.test(err.message) && err.failedAt === 0,
  );
  assert.deepStrictEqual(page.gotos, ["https://x.test/keep"], "the option ran, the next step did not");
});

test("then: end finishes the run successfully on that path and skips the rest", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  const { result } = await run(page, [forkStep([withThen("end")]), nav("https://x.test/next")]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/keep"]);
  assert.strictEqual(result.endedAt, 0);
  assert.ok(result.warnings.some((w) => /run finished at step 1/.test(w)));
});

test("then: rejoin, or no tail at all, carries on with the next recorded step", async () => {
  for (const then of ["rejoin", undefined, "sideways"]) {
    const page = mockPage({ probe: EXISTS_PROBE });
    const { result } = await run(page, [forkStep([withThen(then)]), nav("https://x.test/next")]);
    assert.deepStrictEqual(page.gotos, ["https://x.test/keep", "https://x.test/next"], String(then));
    assert.strictEqual(result.endedAt, undefined);
  }
});

test("then: end inside a repeated step stops instead (ending would silently skip the remaining rows)", async () => {
  const page = mockPage({ probe: EXISTS_PROBE });
  const loop = { type: "for_each", items: "files", as: "f", max_iterations: 3, steps: [forkStep([withThen("end")])] };
  await assert.rejects(() => run(page, [loop], { files: "a,b,c" }), (err) => err.forkDecisionNeeded === true && err.runEnded !== true);
});

test("a fork's clean path never sees a tail", async () => {
  const page = mockPage({ probe: null });
  const { result } = await run(page, [forkStep([withThen("stop")]), nav("https://x.test/next")]);
  assert.deepStrictEqual(page.gotos, ["https://x.test/next"]);
  assert.strictEqual(result.endedAt, undefined);
});
