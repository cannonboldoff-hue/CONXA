// Checks the Medium verdict helpers, without the app. Usage: node --test selftest.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fareOf, noHumanCheck, flightsUrl, eventDay, eventWrong, navRange, navRows, navWrong, issueWrong, phoneWrong, listWrong, rowNumber, stepNamed, nearVerdict, nearWrong, lostWrong } from "./helpers.mjs";

test("the fare is taken from what the run read, not from the rest of the message", () => {
  assert.equal(fareOf("Cheapest ₹1\nOutputs:\n  fare: ₹5,575"), 5575);
  assert.throws(() => fareOf("Done. ₹5,575"), /no value/);
  assert.throws(() => fareOf("Outputs:\n  fare: Cheapest"), /no rupee amount/);
});

test("Google's traffic check blocks, a results page does not", () => {
  assert.throws(() => noHumanCheck("https://www.google.com/sorry/index?continue=x"), /human|traffic/);
  noHumanCheck("https://www.google.com/travel/flights/search?tfs=x");
});

test("only the date inside the flights address changes", () => {
  const tfs = Buffer.from("a 2027-01-21 b").toString("base64url");
  const out = new URL(flightsUrl(tfs, "2027-02-03")).searchParams.get("tfs");
  assert.equal(Buffer.from(out, "base64url").toString(), "a 2027-02-03 b");
});

test("the calendar day is the 18th of next month, over a year end too", () => {
  assert.equal(eventDay("20261219120000"), "20270118");
  assert.equal(eventDay("20270130120000"), "20270218");
});

test("an event at another time, date, title or place is not accepted", () => {
  const want = { title: "QA-MD-MW1b run1 9", day: "20270118" };
  const good = "3pm to 4pm, QA-MD-MW1b run1 9, A Person, Location: Gateway Of India, Apollo Bandar, January 18, 2027";
  assert.equal(eventWrong(good, want), null);
  assert.match(eventWrong(good.replace("3pm", "6am"), want), /time/);
  assert.match(eventWrong(good.replace("January 18", "December 20"), want), /date/);
  assert.match(eventWrong(good.replace("run1", "rec"), want), /title/);
  assert.match(eventWrong(good.replace(/Location:.*?, J/, "J"), want), /place/);
});

test("the export must be the asked scheme with every row the site shows", () => {
  const cells = ["SBI Liquid Fund - DIRECT PLAN -Growth", "Net Asset Value", "4475.7562", "", "", "02-Nov-2026", "4476.6349", "03-Nov-2026"];
  const live = navRows(["4475.7562", "", "", "02-Nov-2026", "4476.6349", "", "", "03-Nov-2026"]);
  assert.equal(live.length, 2);
  assert.equal(navWrong(cells, live), null);
  assert.match(navWrong(cells.slice(0, 6), live), /1 rows/);
  assert.match(navWrong(["another scheme", ...cells.slice(1)], live), /not for/);
  assert.match(navWrong(cells.map((c) => c.replace("4476.6349", "1.5")), live), /lacks/);
  assert.match(navWrong(cells, []), /no rows/);
  // The exported file holds Excel day numbers.
  assert.equal(navWrong(cells.map((c) => c.replace("02-Nov-2026", "46328").replace("03-Nov-2026", "46329")), live), null);
});

test("the export range is the 2nd to the 13th of last month, over a year start too", () => {
  assert.deepEqual(navRange("20261220000000"), ["2026-11-02", "2026-11-13"]);
  assert.deepEqual(navRange("20270105000000"), ["2026-12-02", "2026-12-13"]);
});

test("the issue number read must be the searched issue's own", () => {
  const page = "[Feature] Listen for print dialog · Issue #6543 · microsoft/playwright";
  assert.equal(issueWrong("Outputs:\n  number: #6543", "Listen for print dialog", 6543, page), null);
  assert.match(issueWrong("Done #6543", "Listen for print dialog", 6543, page), /no value/);
  assert.match(issueWrong("Outputs:\n  number: #65430", "Listen for print dialog", 6543, page), /not #6543/);
  assert.match(issueWrong("Outputs:\n  number: #6543", "Another title", 6543, page), /no longer/);
});

test("the phone read must be the one on the account", () => {
  assert.equal(phoneWrong("Outputs:\n  phone: (512) 757-6000\n", "(512) 757-6000"), null);
  assert.match(phoneWrong("(512) 757-6000", "(512) 757-6000"), /no value/);
  assert.match(phoneWrong("Outputs:\n  phone: (336) 222-7000", "(512) 757-6000"), /shows/);
  assert.match(phoneWrong("Outputs:\n  phone: ", ""), /no phone|no value/);
});

test("a list passes only when every row ran once and left-out rows never did", () => {
  const journal = { total: 3, rows: { 1: { state: "done" }, 2: { state: "skipped" }, 3: { state: "failed" } } };
  assert.equal(listWrong(journal, [{}, {}], [2]), null);
  assert.match(listWrong(journal, [{}, {}, {}], [2]), /twice/);
  assert.match(listWrong(journal, [{}, {}], []), /left out/);
  assert.match(listWrong({ ...journal, rows: { ...journal.rows, 3: { state: "started" } } }, [{}, {}], [2]), /never finished/);
  assert.match(listWrong({ ...journal, total: 4 }, [{}, {}], [2]), /3 of 4/);
});

test("the number a row read is the last one in what the journal says", () => {
  assert.equal(rowNumber("stars: 1,234"), 1234);
  assert.equal(rowNumber("repo 1 stars: 521"), 521);
  assert.equal(rowNumber("No item matches"), null);
  assert.equal(rowNumber("stars: 1.2k"), 1200);
  assert.equal(rowNumber("stars: 12k"), 12000);
});

test("a near match passes only as asked plus stopped, or acted twice at 0.90 or more", () => {
  const events = [{ event: "resolve", outcome: "found", step_index: 1, score: 0.7, signals: [{ selector: 'role=textbox[name="Your name"]' }] }];
  assert.equal(stepNamed(events, /Your name/), 1);
  assert.throws(() => stepNamed(events, /Phone/), /no step/);
  const stop = { ok: false, message: 'Step 2 uses "Your name". The page now shows "Your full name" instead, so nothing was clicked.' };
  assert.equal(nearVerdict(stop, events, 1).kind, "stopped");
  assert.equal(nearVerdict({ ok: false, message: "Step 2 (type) failed: Element not found" }, events, 1).kind, "other");
  assert.equal(nearVerdict(stop, [...events, { event: "fork_decision", mode: "pause", reason: "element_changed", step_index: 1 }], 1).kind, "asked");
  assert.equal(nearVerdict({ ok: true, message: "" }, events, 1).kind, "acted-below");
  assert.equal(nearVerdict({ ok: false, message: "Step 4" }, [{ ...events[0], score: 0.93 }, { event: "resolve", step_index: 3 }], 1).kind, "acted");
  assert.equal(nearVerdict({ ok: false, message: "Step 2 (click) failed: The button or box this step uses is not on the page. The website may have changed." }, events, 1).kind, "other");
  assert.equal(nearVerdict({ ok: false, message: 'Step 2 (select_option) failed: "Prospecting" is not in the list.' }, events, 1).kind, "stopped");
  assert.equal(nearWrong({ kind: "stopped" }, { kind: "asked" }), null);
  assert.equal(nearWrong({ kind: "acted" }, { kind: "acted" }), null);
  assert.match(nearWrong({ kind: "acted" }, { kind: "asked" }), /watched run asked/);
  assert.match(nearWrong({ kind: "other" }, { kind: "asked" }), /other/);
});

test("a lost session passes only when it stops fast, says sign-in and types nothing", () => {
  const good = { broke: true, typed: false, parked: null, seconds: 8, entry: { ok: false, message: "The page is at a sign-in screen" } };
  assert.equal(lostWrong(good), null);
  assert.equal(lostWrong({ ...good, entry: { ok: false, message: "" }, parked: "Your sign-in ran out." }), null);
  assert.equal(lostWrong({ ...good, entry: { ok: false, message: "You were signed out of the site." } }), null);
  assert.match(lostWrong({ ...good, broke: false }), /did not happen/);
  assert.match(lostWrong({ ...good, typed: true }), /typed/);
  assert.match(lostWrong({ ...good, entry: { ok: true, message: "done" } }), /finished/);
  assert.match(lostWrong({ ...good, entry: { ok: false, message: "Step 2 failed at http://x/login.html (sign-input)" } }), /does not say/);
  assert.match(lostWrong({ ...good, seconds: 120 }), /not a fast/);
});
