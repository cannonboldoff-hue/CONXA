"use strict";
// A scheduled run has nobody watching: when it stops, this computer says so (ask if watched, stop and alert if not).
const test = require("node:test");
const assert = require("node:assert");
const { notifyCommand, scheduledFailureNote } = require("../../app/schedule/desktop_notify");

const nasty = `x'; Remove-Item C:\ -Recurse; "$(calc)`;

test("the words travel as data, never as part of the command, on Windows and Mac", () => {
  const win = notifyCommand("win32", "Conxa", nasty);
  assert.strictEqual(win.command, "powershell.exe");
  assert.ok(!win.args.join(" ").includes(nasty));
  assert.strictEqual(win.env.CONXA_NOTE_BODY, nasty);

  const mac = notifyCommand("darwin", "Conxa", nasty);
  assert.strictEqual(mac.command, "osascript");
  assert.deepStrictEqual(mac.args.slice(-2), [nasty, "Conxa"]);
  assert.ok(!mac.args.slice(0, -2).join(" ").includes(nasty));

  assert.strictEqual(notifyCommand("linux", "Conxa", "x"), null);
});

test("the alert names the workflow and nothing from the page", () => {
  assert.deepStrictEqual(scheduledFailureNote({ slug: "monthly-report", inputs: { account: "998877" } }), {
    title: "Conxa",
    body: 'The scheduled workflow "monthly-report" did not finish. Open Conxa to see what happened.',
  });
});

test("a missed scheduled run is said too", () => {
  const { scheduledMissedNote } = require("../../app/schedule/desktop_notify");
  assert.deepStrictEqual(scheduledMissedNote({ slug: "monthly-report" }, 3), {
    title: "Conxa",
    body: 'The scheduled workflow "monthly-report" was missed 3 times while this computer could not run it.',
  });
});
