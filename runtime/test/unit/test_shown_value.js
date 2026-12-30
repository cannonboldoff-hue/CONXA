"use strict";
// EZ-87: a "make sure this dropdown shows X" step (handler_hints.choice.kind "shown"), in real Chromium on a
// react-select-like dialog. The recorder reads the same fixture (conxa-cloud/tests/test_recorder_bridge_js.py).

process.env.CONXA_DATA_DIR = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "conxa-shown-"));
process.env.CONXA_DIR = process.env.CONXA_DATA_DIR;
process.env.CONXA_ACTION_TIMEOUT_MS = "2000";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { HANDLERS } = require("../../app/handlers");
const { shownValue } = require("../../app/page_scripts");
const { runPlan } = require("../../app/run");
const pickMemory = require("../../app/popups/pick_memory");
const { failureKind } = require("../../app/recovery/failure_response");

const FIXTURE = fs.readFileSync(path.join(__dirname, "..", "fixtures", "react_select_picker.html"), "utf8");

const step = (value, tag = "input", selector = "#sp") => ({
  type: "select_option", value,
  identity_bundle: { signals: [{ engine: "css", selector, durability: 0.9, orthogonality_class: "structural", unique_at_compile: true }], fingerprint: { tag, role: "combobox", css_class_tokens: [], anchor_phrases: [] }, frame_chain: [] },
  handler_hints: { control_kind: "choice", choice: { kind: "shown", group_label: "Space" } },
});

async function withPage(html, fn) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    await fn(page, () => page.locator("#sp").evaluate(shownValue));
  } finally {
    await browser.close();
  }
}

test("the recorder's words are read back; a placeholder is nothing", () => withPage(FIXTURE, async (page, shows) => {
  assert.strictEqual(await shows(), "Last Used Space");
  assert.strictEqual(await page.locator("#pr").evaluate(shownValue), "");
}));

test("already showing the value: nothing is opened or pressed", () => withPage(FIXTURE, async (page) => {
  await HANDLERS.select_option(page, step("Last Used Space"), {});
  assert.strictEqual(await page.locator("[role=listbox]").count(), 0);
}));

test("another value: the one exact option is picked and read back", () => withPage(FIXTURE, async (page, shows) => {
  await HANDLERS.select_option(page, step("Demo Space"), {});
  assert.strictEqual(await shows(), "Demo Space");
}));

test("no option, or two with the same words, stops and changes nothing", async () => {
  for (const spaces of [["Last Used Space", "Demo Space Two"], ["Demo Space", "Demo Space"]]) {
    await withPage(`<script>window.SPACES = ${JSON.stringify(spaces)}</script>${FIXTURE}`, async (page, shows) => {
      await assert.rejects(HANDLERS.select_option(page, step("Demo Space"), {}), (e) => e.badInput === true);
      assert.strictEqual(await shows(), "Last Used Space");
    });
  }
});

test("a long list is searched when the choice is not in the first ones shown", () => withPage(
  `<script>window.SPACES = ["Last Used Space"]; document.addEventListener("input", () => { const l = document.getElementById("sp-list");
    const o = document.createElement("div"); o.setAttribute("role", "option"); o.textContent = "Demo Space";
    o.onmousedown = (e) => e.preventDefault(); o.onclick = () => { document.getElementById("sp-single").textContent = "Demo Space"; l.remove(); }; l.appendChild(o); }, { once: true });</script>${FIXTURE}`,
  async (page, shows) => {
    await HANDLERS.select_option(page, step("Demo Space"), {});
    assert.strictEqual(await shows(), "Demo Space");
  }));

test("a plain <select> is set by its exact words, or the run stops", () => withPage(
  '<select id="sp"><option value="a">Alpha</option><option value="d">Demo Space</option></select>', async (page, shows) => {
    await HANDLERS.select_option(page, step("Demo Space", "select"), {});
    assert.strictEqual(await shows(), "Demo Space");
    await assert.rejects(HANDLERS.select_option(page, step("Demo", "select"), {}), (e) => e.badInput === true);
    assert.strictEqual(await shows(), "Demo Space");
  }));

const teamStep = (value) => ({
  type: "select_option", value,
  // What the recording saw holds the old value; the button is found by its caption.
  identity_bundle: { signals: [{ engine: "role", selector: 'internal:role=button[name="Team: Some Other (SO)"i]', durability: 0.8, orthogonality_class: "semantic-aria" }], frame_chain: [] },
  handler_hints: { control_kind: "choice", choice: { kind: "shown", group_label: "Team", button: true } },
});

test("a list button named by its value is found by its caption, set, or the run stops", () => withPage(FIXTURE, async (page) => {
  const label = () => page.locator("#team").getAttribute("aria-label");
  await HANDLERS.select_option(page, teamStep("Last Team (LT)"), {});
  assert.strictEqual(await page.locator("[role=menu]").count(), 0);
  await HANDLERS.select_option(page, teamStep("Demo Team (DT)"), {});
  assert.strictEqual(await label(), "Team: Demo Team (DT)");
  await assert.rejects(HANDLERS.select_option(page, teamStep("Gone Team"), {}), (e) => e.badInput === true);
  assert.strictEqual(await label(), "Team: Demo Team (DT)");
}));

test("a check step reads only: it passes on the value, and stops on another without pressing anything", () => withPage(FIXTURE, async (page) => {
  const check = (value) => ({ ...step(value), handler_hints: { control_kind: "choice", choice: { kind: "shown", group_label: "Space", check: true } } });
  await HANDLERS.select_option(page, check("Last Used Space"), {});
  await assert.rejects(HANDLERS.select_option(page, check("Demo Space"), {}), (e) => e.badInput === true);
  assert.strictEqual(await page.locator("[role=listbox]").count(), 0);
}));

test("search words left by a pick that failed are never read as the choice", () => withPage(
  // The wanted option shows only after a search, and cannot be pressed.
  `<script>window.SPACES = ["Last Used Space"]; document.addEventListener("input", () => { const l = document.getElementById("sp-list");
    const o = document.createElement("div"); o.setAttribute("role", "option"); o.textContent = "Demo Space";
    o.setAttribute("aria-disabled", "true"); l.appendChild(o); }, { once: true });</script>${FIXTURE}`,
  async (page, shows) => {
    await assert.rejects(runPlan(page, [step("Demo Space"), send], {}, 0, "shown-stale", { tracker: { emit: () => {} } }));
    assert.strictEqual(await sent(page), false);
    assert.strictEqual(await page.locator("#sp").inputValue(), "");
    assert.strictEqual(await shows(), "Last Used Space");
  }));

// The whole run: the two dropdown steps, then the press that sends the form.
const send = {
  type: "click",
  identity_bundle: { signals: [{ engine: "css", selector: "#go", durability: 0.9, orthogonality_class: "structural", unique_at_compile: true }], fingerprint: { tag: "button", role: "button", css_class_tokens: [], anchor_phrases: [] }, frame_chain: [] },
};
const sent = (page) => page.evaluate(() => window.sent === true);
const go = (page, ...values) => runPlan(page, [teamStep(values[0]), step(values[1]), send], {}, 0, `shown-${values.join("-")}`, { tracker: { emit: () => {} } });

test("a run sends the form when the dropdowns already show, or are set to, the values", () => withPage(FIXTURE, async (page) => {
  await go(page, "Last Team (LT)", "Last Used Space");
  assert.strictEqual(await sent(page), true);
  await page.evaluate(() => { window.sent = false; });
  await go(page, "Demo Team (DT)", "Demo Space");
  assert.strictEqual(await sent(page), true);
}));

test("a run that cannot set one stops before the send", async () => {
  for (const values of [["Gone Team", "Demo Space"], ["Demo Team (DT)", "Gone Space"]]) {
    await withPage(FIXTURE, async (page) => {
      await assert.rejects(go(page, ...values));
      assert.strictEqual(await sent(page), false);
    });
  }
});

test("one ticked dropdown resetting another stops the run before the send", () => withPage(
  // Choosing a space puts the type back to Task, as a project change does.
  `<div role="dialog"><form onsubmit="window.sent = true; return false"><select id="t"><option>Task</option><option>Bug</option></select>
   <select id="sp" onchange="t.value = 'Task'"><option>Old</option><option>Demo Space</option></select><button id="go">Create</button></form></div>`,
  async (page) => {
    const set = (value, id) => step(value, "select", id);
    const check = (value, id) => ({ ...set(value, id), handler_hints: { control_kind: "choice", choice: { kind: "shown", group_label: id, check: true } } });
    const steps = [set("Bug", "#t"), set("Demo Space", "#sp"), check("Bug", "#t"), check("Demo Space", "#sp"), send];
    await assert.rejects(runPlan(page, steps, {}, 0, "shown-reset", { tracker: { emit: () => {} } }));
    assert.strictEqual(await sent(page), false);
  }));

test("a dropdown whose address no longer picks one box stops the run; no other box stands in for it", () => withPage(
  `<div role="dialog"><form onsubmit="window.sent = true; return false"><select id="sp" class="s"><option>Old</option></select>
   <select id="other" class="s"><option>Demo Space</option></select><button id="go">Create</button></form></div>`,
  async (page) => {
    const check = step("Demo Space", "select", "select.s");
    check.selector = "#other";
    check.handler_hints.choice.check = true;
    await assert.rejects(runPlan(page, [check, send], {}, 0, "shown-ambiguous", { tracker: { emit: () => {} } }));
    assert.strictEqual(await sent(page), false);
  }));

test("a form that is drawn late is waited for, the dropdown and the list button both", () => withPage(
  `<div role="dialog" id="d">Loading...</div><script>setTimeout(() => { d.innerHTML = '<button type="button" aria-label="Team: Demo">T</button>'
   + '<form onsubmit="window.sent = true; return false"><select id="sp"><option>Demo Space</option></select><button id="go">Create</button></form>'; }, 4000)</script>`,
  async (page) => {
    await runPlan(page, [step("Demo Space", "select"), send], {}, 0, "shown-late", { tracker: { emit: () => {} } });
    assert.strictEqual(await sent(page), true);
    await page.setContent(`<div id="d"></div><script>setTimeout(() => { d.innerHTML = '<button aria-label="Team: Demo">T</button>'; }, 4000)</script>`);
    await HANDLERS.select_option(page, teamStep("Demo"), {});
  }));

// EZ-93: react-select groups ("Recent" above "All") show the wanted row twice.
const GROUPED = (groups) => `<div role="dialog"><form onsubmit="window.sent = true; this.append('Created'); return false">
  <div class="c"><div id="one">Old</div><input id="sp" role="combobox" aria-controls="l"></div><div id="l" role="listbox" hidden></div>
  <button id="go">Create</button></form></div><script>
  window.sent = false; // setContent keeps the window
  ${JSON.stringify(groups)}.forEach(([heading, rows]) => {
    const g = l.appendChild(document.createElement("div")); g.appendChild(document.createElement("div")).textContent = heading;
    const box = g.appendChild(document.createElement("div"));
    rows.forEach((name) => { const o = box.appendChild(document.createElement("div")); o.setAttribute("role", "option"); o.textContent = name;
      o.onmousedown = (e) => e.preventDefault(); o.onclick = () => { one.textContent = name; window.under = heading; l.hidden = true; }; });
  });
  sp.onclick = () => { l.hidden = false; }; sp.onblur = () => { l.hidden = true; };</script>`;
const TWICE = [["Recent Spaces", ["Demo Space"]], ["All Spaces", ["Other", "Demo Space"]]];
const run = (page, more = {}) => runPlan(page, [step("Demo Space"), send], {}, 0, "shown-twice", { tracker: { emit: () => {} }, ...more });
const paused = async (promise) => { let got; await assert.rejects(promise, (e) => { got = e; return true; }); return got; };

test("two rows with the same words: a watched run asks, the answer is kept, and it holds only for the same rows", () =>
  withPage(GROUPED(TWICE), async (page) => {
    const asked = await paused(run(page, { answerPopups: true }));
    assert.strictEqual(asked.forkPause, true);
    assert.deepStrictEqual(asked.info.choices.slice(0, 2).map((c) => c.id),
      ['Demo Space, under "Recent Spaces"', 'Demo Space, under "All Spaces"']);
    assert.strictEqual(await sent(page), false);

    const answer = asked.info.choices[1].id;
    await runPlan(page, [step("Demo Space"), send], { __pick_choice_0: answer }, 0, "shown-twice", { tracker: { emit: () => {} }, answerPopups: true });
    assert.strictEqual(await page.evaluate(() => window.under), "All Spaces");
    assert.strictEqual(await sent(page), true);

    // A later unwatched run with the kept answer picks the same row.
    const savedPicks = { [pickMemory.keyOf("0", asked.info.asked)]: answer };
    await page.setContent(GROUPED(TWICE));
    await run(page, { savedPicks, scheduled: true });
    assert.strictEqual(await page.evaluate(() => window.under), "All Spaces");

    // The rows changed: the kept answer picks nothing.
    await page.setContent(GROUPED([["Starred", ["Demo Space"]], ["All Spaces", ["Demo Space"]]]));
    await assert.rejects(run(page, { savedPicks }));
    assert.strictEqual(await sent(page), false);
  }));

test("nobody watching and nothing kept: stops before the send, in plain words", () => withPage(GROUPED(TWICE), async (page) => {
  // Landmarks that are not on the page: any other failure would add "may have been redesigned".
  const structuralFingerprint = { landmarks: ["Alpha", "Beta", "Gamma"].map((name) => ({ kind: "button", role: "button", name, intent: name })) };
  const drifted = [];
  const err = await paused(run(page, { scheduled: true, answerPopups: true, structuralFingerprint,
    tracker: { emit: (e) => { if (e === "drift_detected") drifted.push(e); } } }));
  assert.strictEqual(drifted.length, 1);
  assert.ok(!(err.warnings || []).some((w) => /redesigned/.test(w)));
  assert.match(err.message, /"Space" could not be set to "Demo Space": the list shows it 2 times, so the run stopped before the form was sent\./);
  assert.doesNotMatch(err.message, /redesigned/);
  assert.strictEqual(failureKind(err), "dropdown_needs_choice");
  assert.strictEqual(await sent(page), false);
}));

test("rows that read exactly alike are asked by their place and never kept", () => withPage(
  GROUPED([["Spaces", ["Demo Space", "Demo Space"]]]), async (page) => {
    const asked = await paused(run(page, { answerPopups: true }));
    assert.strictEqual(asked.info.noMemory, true);
    assert.match(asked.info.choices[1].id, /number 2 from the top/);
    const savedPicks = { [pickMemory.keyOf("0", asked.info.asked)]: asked.info.choices[1].id };
    await page.setContent(GROUPED([["Spaces", ["Demo Space", "Demo Space"]]]));
    await assert.rejects(run(page, { savedPicks, scheduled: true }));
    assert.strictEqual(await sent(page), false);
  }));

// The shape of Jira's space list: a button that opens and closes, groups named by a heading that is itself a
// menu item hidden from the accessibility tree.
const MENU = `<div role="dialog"><button type="button" id="team" aria-label="Team: Old">T</button><div id="m"></div>
  <form onsubmit="window.sent = true; this.append('Created'); return false"><button id="go">Create</button></form></div><script>
  window.sent = false;
  team.onclick = () => {
    if (m.firstChild) return m.replaceChildren();
    for (const [n, heading] of ["Recent", "All"].entries()) {
      const g = m.appendChild(document.createElement("div")); g.setAttribute("role", "group"); g.setAttribute("aria-labelledby", "h" + n);
      g.innerHTML = '<div role="menuitem" aria-hidden="true" id="h' + n + '">' + heading + '</div><button type="button" role="menuitem">Demo</button>';
      g.lastChild.onclick = () => { window.under = heading; team.setAttribute("aria-label", "Team: Demo"); m.replaceChildren(); };
    }
  };</script>`;

test("a list button with the wanted row twice: asked, then the answered row is pressed on the same open page", () =>
  withPage(MENU, async (page) => {
    const go = (inputs = {}) => runPlan(page, [teamStep("Demo"), send], inputs, 0, "shown-menu", { tracker: { emit: () => {} }, answerPopups: true });
    const asked = await paused(go());
    assert.deepStrictEqual(asked.info.choices.slice(0, 2).map((c) => c.id), ['Demo, under "Recent"', 'Demo, under "All"']);
    await go({ __pick_choice_0: asked.info.choices[1].id });
    assert.strictEqual(await page.evaluate(() => window.under), "All");
    assert.strictEqual(await sent(page), true);
  }));

// The second group arrives late, after the list opened.
const LATE = MENU.replace("for (const [n, heading] of [\"Recent\", \"All\"].entries()) {", "const add = (heading, n) => {")
  .replace("m.replaceChildren(); };\n    }\n  };", "m.replaceChildren(); };\n    };\n    add(\"Recent\", 0); setTimeout(() => add(\"All\", 1), 1500);\n  };");

test("a late second group is waited for: the answered row is pressed, never the one that came first", () =>
  withPage(LATE, async (page) => {
    const answer = 'Demo, under "All"';
    await runPlan(page, [teamStep("Demo"), send], { __pick_choice_0: answer }, 0, "shown-late-group", { tracker: { emit: () => {} }, answerPopups: true });
    assert.strictEqual(await page.evaluate(() => window.under), "All");
    // A kept answer, nobody watching, and that row never comes: stops before the send.
    await page.setContent(MENU.replace('["Recent", "All"]', '["Recent"]'));
    const savedPicks = { [pickMemory.keyOf("0", "Demo rows abc")]: answer };
    await assert.rejects(runPlan(page, [teamStep("Demo"), send], {}, 0, "shown-late-group", { tracker: { emit: () => {} }, savedPicks, scheduled: true }));
    assert.strictEqual(await sent(page), false);
  }));

test("another menu on the page does not pass for the button's own list on resume", () => withPage(
  `<div role="menu"><button role="menuitem">Help</button></div>${MENU}`, async (page) => {
    const go = (inputs = {}) => runPlan(page, [teamStep("Demo"), send], inputs, 0, "shown-nav", { tracker: { emit: () => {} }, answerPopups: true });
    const asked = await paused(go());
    await go({ __pick_choice_0: asked.info.choices[1].id });
    assert.strictEqual(await page.evaluate(() => window.under), "All");
  }));
