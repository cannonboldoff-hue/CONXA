"use strict";
// MD-48: a recorded drop-down choice was renamed on the site ("Prospecting" to "Prospecting (new)"). A watched run asks,
// with the near choices and "None of these"; every other run stops, and nothing is pressed.

process.env.CONXA_ACTION_TIMEOUT_MS = "800";
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { runPlan } = require("../../app/run");
const pickMemory = require("../../app/pick_memory");

let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(async () => { await browser.close(); });

const tracker = { emit() {}, newRun() {}, flush() {} };
const RECORDED = ["Prospecting", "Qualification", "Closed Won"];
const RENAMED = ["Prospecting (new)", "Qualification", "Closed Won"];
const save = { type: "click", destructive: true, source_step_key: "save", identity_bundle: { signals: [{ engine: "css-id", selector: "#save", durability: 0.9 }], fingerprint: { role: "button", tag: "button", inner_text: "Save" }, frame_chain: [] } };

// Each kind of drop-down: the page, the recorded step, and what the form holds.
const KINDS = {
  drawn: {
    html: (rows) => `<button id="open" role="combobox" onclick="l.hidden = !l.hidden">Stage</button><div id="v">none</div>
      <ul id="l" role="listbox" aria-label="Stage" hidden>${rows.map((r) => `<li role="option" onclick="window.n = (window.n || 0) + 1; v.textContent = this.innerText; l.hidden = true">${r}</li>`).join("")}</ul>`,
    step: { type: "select_option", identity_bundle: { signals: [{ engine: "attr", selector: "[data-value='Prospecting']", durability: 0.9 }], fingerprint: { role: "option", tag: "li", inner_text: "Prospecting" }, frame_chain: [] } },
    kind: "aria_listbox",
    value: (page) => page.innerText("#v"),
    start: "none",
  },
  native: {
    html: (rows) => `<select id="s"><option>--</option>${rows.map((r) => `<option>${r}</option>`).join("")}</select>`,
    step: { type: "select", identity_bundle: { signals: [{ engine: "css-id", selector: "#s", durability: 0.9 }], fingerprint: { tag: "select" }, frame_chain: [] } },
    kind: "select",
    value: (page) => page.$eval("#s", (s) => s.selectedOptions[0].text),
    start: "--",
  },
};
const stepOf = (k, over = {}, recorded = RECORDED) => ({
  ...KINDS[k].step, value: "Prospecting", source_step_key: "stage", ...over,
  handler_hints: { control_kind: "choice", choice: { kind: KINDS[k].kind, multi: false, group_label: "Stage", opener_selector: k === "drawn" ? "#open" : "",
    options: recorded.map((label) => ({ label, value: label, selector: `[data-value='${label}']` })) } },
});
const open = async (k, rows) => {
  const page = await browser.newPage();
  await page.setContent(`${KINDS[k].html(rows)}<button id="save">Save</button>`);
  return page;
};
const fail = (page, steps, opts, inputs = {}, from = 0) => runPlan(page, steps, inputs, from, "renamed", { tracker, ...opts }).then(() => null, (e) => e);

for (const k of Object.keys(KINDS)) {
  test(`${k}: a watched run asks with the near choice, and the answer is picked, also when the list was closed meanwhile`, async () => {
    for (const closeFirst of [false, true]) {
      const page = await open(k, RENAMED);
      const steps = [stepOf(k), save];
      const pause = await fail(page, steps, { answerPopups: true });
      assert.ok(pause && pause.forkPause, String(pause && pause.message));
      assert.deepStrictEqual(pause.info.choices.map((c) => c.label), ["Prospecting (new)", "None of these, stop the run"]);
      assert.strictEqual(pause.info.asked, "Prospecting");
      assert.strictEqual(await KINDS[k].value(page), KINDS[k].start);
      if (closeFirst && k === "drawn") await page.$eval("#l", (l) => { l.hidden = true; });
      const e = await fail(page, [stepOf(k)], { answerPopups: true, isResume: true }, { __pick_choice_0: "Prospecting (new)" });
      assert.strictEqual(e, null, String(e && e.message));
      assert.strictEqual(await KINDS[k].value(page), "Prospecting (new)");
      await page.close();
    }
  });

  test(`${k}: a run nobody watches, a scheduled or dry run, and a step that cannot be undone stop, naming the choices`, async () => {
    for (const [opts, over] of [[{}, {}], [{ answerPopups: true, scheduled: true }, {}], [{ answerPopups: true, dryRun: true }, {}], [{ answerPopups: true }, { destructive: true }]]) {
      const page = await open(k, RENAMED);
      const e = await fail(page, [stepOf(k, over), save], opts);
      if (opts.dryRun && !e) { assert.strictEqual(await KINDS[k].value(page), KINDS[k].start); await page.close(); continue; }
      assert.ok(e && !e.forkPause, JSON.stringify(opts));
      assert.match(e.message, /failed: The list does not show exactly one choice called "Prospecting"\..* It shows: .*Prospecting \(new\), Qualification, Closed Won\./);
      assert.doesNotMatch(e.message, /unexpected/);
      assert.strictEqual(await KINDS[k].value(page), KINDS[k].start);
      await page.close();
    }
  });

  test(`${k}: inside a loop it stops`, async () => {
    const page = await open(k, RENAMED);
    const loop = { type: "for_each", items: "rows", as: "row", max_iterations: 2, source_step_key: "loop", steps: [stepOf(k)] };
    const e = await fail(page, [loop], { answerPopups: true }, { rows: "a" });
    assert.ok(e && !e.forkPause);
    assert.match(e.message, /does not show exactly one choice called "Prospecting"/);
    assert.strictEqual(await KINDS[k].value(page), KINDS[k].start);
    await page.close();
  });

  test(`${k}: the kept answer is used by a run nobody watches; the recorded choice, once back, beats it`, async () => {
    const savedPicks = { [pickMemory.keyOf("stage", "Prospecting")]: "Prospecting (new)" };
    for (const [rows, want] of [[RENAMED, "Prospecting (new)"], [["Prospecting (new)", "Prospecting"], "Prospecting"]]) {
      const page = await open(k, rows);
      assert.strictEqual(await fail(page, [stepOf(k)], { savedPicks, scheduled: true }), null);
      assert.strictEqual(await KINDS[k].value(page), want);
      await page.close();
    }
  });

  test(`${k}: "None of these" stops, and choices that are not near are never offered`, async () => {
    const page = await open(k, RENAMED);
    const stopped = await fail(page, [stepOf(k)], { answerPopups: true, isResume: true }, { __pick_choice_0: "__stop__" });
    assert.match(stopped.message, /as you chose/);
    await page.close();
    for (const rows of [["Lead", "Qualification"], ["Not Prospecting", "Qualification"], ["Prospecting (new)", "Prospecting (new)"]]) {
      const other = await open(k, rows);
      const e = await fail(other, [stepOf(k)], { answerPopups: true });
      assert.ok(e && !e.forkPause, rows.join());
      assert.match(e.message, /does not show exactly one choice called "Prospecting"/);
      assert.strictEqual(await KINDS[k].value(other), KINDS[k].start);
      await other.close();
    }
  });

  test(`${k}: another recorded choice, or the same words in another order, is never taken alone`, async () => {
    for (const [value, recorded, live] of [
      ["Savings to Checking", ["Savings to Checking", "Checking to Savings"], "Checking to Savings"],
      ["USD to INR", ["USD to INR"], "INR to USD"],
      ["Transfer from Savings to Checking", ["Transfer from Savings to Checking"], "Transfer from Checking to Savings A"],
      ["Symmetrical", ["Symmetrical", "Asymmetrical"], "Asymmetrical"],
      ["Contractor", ["Contractor", "Contractors"], "Contractors"],
      ["Hotel ★★★", ["Hotel ★★★", "Hotel ★★"], "Hotel ★★"],
    ]) {
      for (const opts of [{ scheduled: true }, { answerPopups: true }]) {
        const page = await open(k, [live, "Other"]);
        const e = await fail(page, [stepOf(k, { value }, recorded)], opts);
        assert.strictEqual(await KINDS[k].value(page), KINDS[k].start, value);
        assert.strictEqual(!!(e && e.forkPause), !!opts.answerPopups, `${value}: ${e && e.message}`);
        if (e.forkPause) assert.deepStrictEqual(e.info.choices.map((c) => c.label), [live, "None of these, stop the run"]);
        else assert.doesNotMatch(JSON.stringify(e.warnings || []), /I picked/);
        await page.close();
      }
      // The person's own answer, now or kept, is taken.
      for (const [opts, inputs] of [[{ isResume: true, answerPopups: true }, { __pick_choice_0: live }], [{ scheduled: true, savedPicks: { [pickMemory.keyOf("stage", value)]: live } }, {}]]) {
        const page = await open(k, [live, "Other"]);
        const e = await fail(page, [stepOf(k, { value }, recorded)], opts, inputs);
        assert.strictEqual(e, null, `${value}: ${e && e.message}`);
        assert.strictEqual(await KINDS[k].value(page), live);
        await page.close();
      }
    }
  });

  test(`${k}: a choice that differs only by a symbol is never taken alone; one that differs only by punctuation is`, async () => {
    for (const [value, live] of [["Hotel ★★★", "Hotel ★★"], ["Rh -", "Rh +"], ["Rh (-)", "Rh"], ["Grade A*", "Grade A"]]) {
      for (const [opts, steps] of [[{ scheduled: true }, [stepOf(k, { value }, [value]), save]], [{ scheduled: true }, [stepOf(k, { value }, [value])]], [{ answerPopups: true }, [stepOf(k, { value }, [value]), save]]]) {
        const page = await open(k, [live, "Other"]);
        const e = await fail(page, steps, opts);
        assert.strictEqual(await KINDS[k].value(page), KINDS[k].start, `${value} took ${live}`);
        assert.strictEqual(!!(e && e.forkPause), !!opts.answerPopups, `${value}: ${e && e.message}`);
        await page.close();
      }
      const page = await open(k, [live, "Other"]); // an answer the recording never saw, gone again
      const e = await fail(page, [stepOf(k)], { answerPopups: true, isResume: true }, { __pick_choice_0: value });
      assert.ok(e && !e.forkPause);
      assert.strictEqual(await KINDS[k].value(page), KINDS[k].start, `answer ${value} took ${live}`);
      await page.close();
    }
    for (const [value, live] of [["Closed Won", "Closed - Won"], ["Closed (Won) - Deal", "Closed Won – Deal"], ["Rh -", "Rh −"]]) {
      const page = await open(k, [live, "Other"]);
      const e = await fail(page, [stepOf(k, { value }, [value])], { scheduled: true });
      assert.strictEqual(e, null, `${value}: ${e && e.message}`);
      assert.strictEqual(await KINDS[k].value(page), live);
      await page.close();
    }
  });

  test(`${k}: a person's answer is that choice or nothing, never a near one`, async () => {
    for (const [answer, live] of [["Checking from Savings", "Savings from Checking"], ["Prospecting (new)", "Prospecting (news)"], ["★★★", "★★"]]) {
      const page = await open(k, [live, "Other"]);
      const e = await fail(page, [stepOf(k)], { answerPopups: true, isResume: true }, { __pick_choice_0: answer });
      assert.ok(e && !e.forkPause, answer);
      assert.strictEqual(await KINDS[k].value(page), KINDS[k].start, answer);
      await page.close();
    }
  });

  test(`${k}: a sure match (0.90 or more) is taken alone, but not when a step that cannot be undone follows`, async () => {
    const page = await open(k, ["Prospectting", "Qualification"]);
    assert.strictEqual(await fail(page, [stepOf(k)], {}), null);
    assert.strictEqual(await KINDS[k].value(page), "Prospectting");
    await page.close();
    const strict = await open(k, ["Prospectting", "Qualification"]);
    assert.ok(await fail(strict, [stepOf(k), save], {}));
    assert.strictEqual(await KINDS[k].value(strict), KINDS[k].start);
    await strict.close();
  });
}

test("drawn: a slow list that shows a near choice first still gets the recorded one", async () => {
  const page = await open("drawn", ["Prospecting (old)"]);
  await page.evaluate(() => {
    let n = 0;
    const t = setInterval(() => { save.dataset.n = String(++n); save.textContent = `Save ${n}`; if (n > 14) { clearInterval(t); l.children[0].textContent = "Prospecting"; } }, 100);
  });
  assert.strictEqual(await fail(page, [stepOf("drawn")], {}), null);
  assert.strictEqual(await KINDS.drawn.value(page), "Prospecting");
  await page.close();
});

test("a choice added by the site is the kept answer to a value that fits two recorded ones", async () => {
  const step = stepOf("drawn", { value: "Pro" });
  step.handler_hints.choice.options.push({ label: "Proposal", value: "Proposal", selector: "[data-value='Proposal']" });
  const page = await open("drawn", ["Prospecting (new)", "Proposal"]);
  assert.strictEqual(await fail(page, [step], { savedPicks: { [pickMemory.keyOf("stage", "Pro")]: "Prospecting (new)" } }), null);
  assert.strictEqual(await KINDS.drawn.value(page), "Prospecting (new)");
  await page.close();
});
