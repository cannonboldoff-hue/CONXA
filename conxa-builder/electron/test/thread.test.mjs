// Plain node:test for the conversation thread reducer (renderer/src/lib/thread.ts).
//   node --experimental-strip-types --test test/thread.test.mjs

import assert from "node:assert/strict";
import test from "node:test";
import {
  applyDelta,
  clockTime,
  earlierLabel,
  editableMessageId,
  mergeLoadedPage,
  openCards,
  prependPage,
  requestToStart,
  upsertItem,
  upsertMany,
  visibleItems,
} from "../renderer/src/lib/thread.ts";

const msg = (id, text, kind = "user_message") => ({ id, ts: "2026-10-18T10:00:00Z", kind, text });
const card = (card_id, revision, state, extra = {}) => ({
  id: `it_${card_id}_${revision}`, ts: `2026-10-18T10:0${revision}:00Z`, kind: "card", card_id, revision, state, card_type: "question", ...extra,
});

test("the same item arriving twice changes nothing", () => {
  const a = upsertItem([], msg("1", "hi"));
  assert.equal(upsertItem(a, msg("1", "hi")).length, 1);
});

test("a revised card replaces the old one in place and keeps its first timestamp", () => {
  let items = upsertMany([], [msg("1", "before"), card("c1", 1, "open"), msg("2", "after")]);
  items = upsertItem(items, card("c1", 2, "answered", { receipt: "Kept" }));
  assert.deepEqual(items.map((i) => i.card_id ?? i.text), ["before", "c1", "after"]);
  assert.equal(items[1].state, "answered");
  assert.equal(items[1].receipt, "Kept");
  assert.equal(items[1].ts, "2026-10-18T10:01:00Z"); // position and time come from the first revision
});

test("a stale revision that arrives late loses", () => {
  let items = upsertItem([], card("c1", 3, "applied"));
  items = upsertItem(items, card("c1", 2, "applying"));
  assert.equal(items[0].state, "applied");
});

test("older pages are prepended without duplicating what is on screen", () => {
  const onScreen = [msg("3", "c"), card("c9", 1, "open")];
  const older = [msg("1", "a"), msg("2", "b"), msg("3", "c"), card("c9", 1, "open")];
  const merged = prependPage(onScreen, older);
  assert.deepEqual(merged.map((i) => i.card_id ?? i.text), ["a", "b", "c", "c9"]);
});

test("open cards are the ones waiting on a person", () => {
  const items = [card("a", 1, "open"), card("b", 1, "answered"), msg("1", "x")];
  assert.deepEqual(openCards(items).map((i) => i.card_id), ["a"]);
});

test("summaries and import markers never render", () => {
  const items = [msg("1", "hi"), { id: "s", ts: "", kind: "summary", text: "..." }, { id: "m", ts: "", kind: "import_marker" }];
  assert.equal(visibleItems(items).length, 1);
});

test("the same needs-your-answer card twice in a row reads as one", () => {
  const ask = (id, reason) => ({ id, ts: "", kind: "card", card_id: id, card_type: "autofix", state: "needs_answer", reason });
  assert.equal(visibleItems([ask("a", "No row shows Zed."), ask("b", "No row shows Zed.")]).length, 1);
  assert.equal(visibleItems([ask("a", "No row shows Zed."), ask("b", "A date could not be read.")]).length, 2);
});

test("the earlier row names what is folded inside it in plain words", () => {
  const ev = (id, text) => ({ id, ts: "", kind: "event", text });
  assert.equal(earlierLabel([ev("1", "Workflow created"), ev("2", "Signed in to Billing Portal"), ev("3", "Recording saved")]),
    "Earlier · workflow created, signed in to billing portal, recording saved");
  assert.equal(earlierLabel([msg("1", "a"), msg("2", "b")]), "Earlier · 2 items");
});

test("streamed deltas accumulate per turn and a new turn starts fresh", () => {
  let s = applyDelta(null, "t1", "Hel");
  s = applyDelta(s, "t1", "lo");
  assert.deepEqual(s, { turnId: "t1", text: "Hello" });
  assert.deepEqual(applyDelta(s, "t2", "Hi"), { turnId: "t2", text: "Hi" });
  assert.equal(applyDelta(s, "t1", ""), s);
});

test("clock time tolerates a bad date", () => {
  assert.equal(clockTime("not a date"), "");
  assert.equal(clockTime(undefined), "");
  assert.match(clockTime("2026-10-18T15:06:00Z", "en-US"), /\d/);
  // A message from another day says the day; one from today shows only the time.
  const now = new Date("2026-10-18T20:00:00");
  assert.doesNotMatch(clockTime("2026-10-18T15:06:00", "en-US", now), /Oct/);
  assert.match(clockTime("2026-10-17T15:06:00", "en-US", now), /Oct 17/);
});

// WF-12 12.7: "Edit and resend" and "New conversation".
test("a retract drops the replaced messages and is never stored itself", () => {
  const items = upsertMany([], [msg("1", "keep"), msg("2", "old"), msg("3", "old reply", "assistant_message")]);
  const after = upsertItem(items, { id: "r", ts: "2026-10-18T10:01:00Z", kind: "retract", ids: ["2", "3"] });
  assert.deepEqual(after.map((i) => i.id), ["1"]);
  assert.equal(upsertItem(after, { id: "r", ts: "x", kind: "retract", ids: ["2", "3"] }), after);
});

test("only the last message is editable, and only while just replies followed it", () => {
  const base = [msg("1", "first"), msg("2", "re", "assistant_message"), msg("3", "last"), msg("4", "re", "assistant_message")];
  assert.equal(editableMessageId(base), "3");
  assert.equal(editableMessageId([...base, card("c1", 1, "open")]), null);
  assert.equal(editableMessageId([...base, { id: "d", ts: "z", kind: "new_conversation" }]), null);
  assert.equal(editableMessageId([...base.slice(0, 3), { ...msg("4", "ok", "assistant_message"), routed: "test" }]), null);
  // A card above that changed after the message was sent (an answer, an Undo) also blocks it.
  assert.equal(editableMessageId([card("c0", 2, "answered", { updated_ts: "2026-10-18T10:05:00Z" }), ...base]), null);
  assert.equal(editableMessageId([{ ...msg("9", "x"), hidden: true }]), null);
  assert.equal(editableMessageId([]), null);
});

// WF-15 F2: leave a workflow during a test and come back. The reload is the newest page only; an old failed test
// card still held locally must not be appended below it, while a card revised in the page and an item that
// arrived by event during the load are kept.
test("a reload keeps the newest page in order and drops local history older than it", () => {
  const at = (id, t, extra = {}) => ({ id, ts: `2026-11-21T05:${t}:00Z`, kind: "assistant_message", text: id, ...extra });
  const oldFail = { id: "it_old", ts: "2026-11-21T05:10:00Z", kind: "card", card_id: "c_old", revision: 3, state: "failed" };
  const run = { id: "it_run_1", ts: "2026-11-21T05:30:00Z", kind: "card", card_id: "c_run", revision: 1, state: "running" };
  const local = [at("old works", "05"), oldFail, at("lets test", "29"), run, at("live", "40")];
  const page = [at("lets test", "29"), { ...run, id: "it_run_2", revision: 2, state: "passed" }, at("it works", "36")];
  const out = mergeLoadedPage(local, page);
  assert.deepEqual(out.map((i) => i.id), ["lets test", "it_run_2", "it works", "live"]);
  assert.equal(out[1].state, "passed");
  assert.deepEqual(mergeLoadedPage(local, []).map((i) => i.id), local.map((i) => i.id));
});

// MD-46: "Run" in My workflows on a chat already opened in this session. Until the chat reloads it still holds only the
// earlier request, with its own old values; "Auto approve" started that one.
test("only the request just made is started, never an earlier one still on screen", () => {
  const ask = (id, inputs) => ({ id, ts: "2026-12-24T10:06:00Z", kind: "assistant_message", text: "", reply: { tool: "run", inputs } });
  const before = [ask("old", { amount: "500" }), { ...msg("n1", "It finished.", "assistant_message"), for: "old" }];
  assert.equal(requestToStart(before, "new"), undefined); // not reloaded yet: wait
  const after = [...before, ask("new", {})];
  assert.deepEqual(requestToStart(after, "new")?.reply.inputs, {});
  assert.equal(requestToStart([...after, msg("n2", "An earlier run finished.", "assistant_message")], "new")?.id, "new");
  assert.equal(requestToStart([...after, ask("newer", {})], "new"), undefined); // replaced by a newer one
  assert.equal(requestToStart([...after, { ...msg("n3", "Done.", "assistant_message"), for: "new" }], "new"), undefined); // already ran
  assert.equal(requestToStart(after, undefined), undefined); // the backend named none: the person presses
});
