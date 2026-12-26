"use strict";
// Doing again what a person did: when, on which page, and never twice.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { click, popup, PAGE, run, bar, press, sigOf, waitBar } = require("../fixtures/learned_steps_page");

test("Every time waits a few seconds for the popup and goes on without it", async () => {
  const html = popup("Fee due 200");
  const have = [{ id: "a", often: "always", step_key: "Send", signature: await sigOf(html), steps: [click("Pay fee")] }];
  const late = await run(PAGE("", `setTimeout(() => document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(html)}), 1500);`), [click("Send")], { watched: false, have });
  assert.ifError(late.error);
  assert.deepStrictEqual(late.log, ["popup:Pay fee", "send"]);
  const none = await run(PAGE(""), [click("Send")], { watched: false, have });
  assert.ifError(none.error);
  assert.deepStrictEqual(none.log, ["send"]);
});

test("a run parked for the person never does their step again when it goes on", async () => {
  const { error, log } = await run(PAGE(""), [click("Send"), click("Next")], { inputs: { __handover_did_1: true } });
  assert.ifError(error);
  assert.deepStrictEqual(log, ["next"]);
});

// handover_steps.json is what the app's compiler made of handover_recording.json (conxa-cloud/tests/test_learned_steps.py
// builds the same): a reason typed, a button in a frame, then Continue.
test("steps the app built from a recorded hand-over do the same thing on the page, frame and typing included", async () => {
  const box = '<label>Reason <input id="reason" name="reason" oninput="window.typed = this.value"></label><iframe name="terms" src="/inner"></iframe>';
  const html = popup("Why are you here?", "<button data-x>Continue</button>", box);
  const have = [{ id: "a", often: "sometimes", step_key: "Send", signature: await sigOf(html), steps: require("../fixtures/handover_steps.json") }];
  const frame = '<button id="agree" onclick="parent.did(\'agree\'); this.remove()">I agree</button>';
  const { error, log } = await run(PAGE(html, 'document.querySelector("[data-x]").addEventListener("click", () => did(window.typed));'), [click("Send")], { watched: false, have, frame });
  assert.ifError(error);
  assert.deepStrictEqual(log, ["agree", "Quarterly audit", "popup:Continue", "send"]);
});

test("what is done after Done is never part of it, and a request sent a moment later asks the second question", async () => {
  const two = popup("Fee", "<button data-x>Continue</button><button data-x>Delete</button>");
  const more = "document.body.insertAdjacentHTML('beforeend', '<button style=\"position:fixed;top:300px;z-index:9\" onclick=\"did(1)\">Proceed</button>')";
  const after = await run(PAGE(two), [click("Send")], { person: async (page) => {
    await waitBar(page);
    await press(page, "Continue");
    await bar(page, "Done");
    await page.locator("#__conxa_handover_banner__").getByRole("button", { name: "Sometimes" }).waitFor();
    await page.evaluate(more);
    await page.getByRole("button", { name: "Proceed" }).click();
    await bar(page, "Sometimes");
  } });
  assert.ifError(after.error);
  assert.deepStrictEqual(after.kept, []);
  assert.match(after.warnings.join(), /something was done after Done/);
  const slow = await run(PAGE(popup("Fee", "<button data-x>Continue</button><button data-x>Delete</button>"), 'document.querySelector("[data-x]").addEventListener("click", () => setTimeout(() => fetch("http://desk.test/pay", { method: "POST" }), 1500));'),
    [click("Send")], { person: async (page) => {
      await waitBar(page);
      await press(page, "Continue");
      await bar(page, "Done");
      await bar(page, "Sometimes");
      await bar(page, "Yes");   // asked only when something was sent
    } });
  assert.ifError(slow.error);
  assert.strictEqual(slow.kept[0].sent, true);
});

test("a learned press that cannot be undone is not pressed again after the run was parked and came back", async () => {
  const html = popup("Fee due 200");
  const have = [{ id: "a", often: "sometimes", step_key: "Send", signature: await sigOf(html), steps: [click("Pay fee", { destructive: true })] }];
  const first = await run(PAGE(html), [click("Send")], { watched: false, have });
  assert.deepStrictEqual(first.inputs.__by_hand, ["a"]);   // server.js carries it over every pause (_producedInputs)
  const back = await run(PAGE(html), [click("Send")], { watched: false, have, inputs: { __by_hand: first.inputs.__by_hand } });
  assert.deepStrictEqual(back.log, []);
  assert.ok(back.error);
  const server = fs.readFileSync(path.join(__dirname, "../../app/server.js"), "utf8");
  assert.doesNotMatch(server, /__by_hand = true/);
});

test("a step the person did as well while the popup was theirs is not done again, and nothing is kept", async () => {
  for (const when of ["before", "after"]) {
    const { error, log, kept } = await run(PAGE(popup("Fee due 200")), [click("Send"), click("Next")], { person: async (page) => {
      await waitBar(page);
      await page.getByText("Move this bar").click();
      await press(page, "Pay fee");
      if (when === "before") await page.getByRole("button", { name: "Send" }).click();
      await bar(page, "Done");
      if (when === "after") {
        await page.locator("#__conxa_handover_banner__").getByRole("button", { name: "Just once" }).waitFor();
        await page.getByRole("button", { name: "Send" }).click();
        await bar(page, "Just once");
      }
    } });
    assert.ifError(error);
    assert.deepStrictEqual(log, ["popup:Pay fee", "send", "next"], when);
    assert.deepStrictEqual(kept, []);
  }
  // A popup's own button may be called the same: that is not the step.
  const second = `document.querySelector("[data-x]").addEventListener("click", () => document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(popup("Send it?", "<button data-x>Send</button>"))}));`;
  const same = await run(PAGE(popup("Fee", "<button data-x>Continue</button><button data-x>Delete</button>"), second), [click("Send")], { person: async (page) => {
    await waitBar(page);
    await press(page, "Continue");
    await press(page, "Send");
    await bar(page, "Done");
    await bar(page, "Just once");
  } });
  assert.deepStrictEqual(same.log, ["popup:Continue", "popup:Send", "send"]);
});
