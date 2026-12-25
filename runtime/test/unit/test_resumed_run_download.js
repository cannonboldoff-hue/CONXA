"use strict";
// PG-16: a run that paused to ask the person and then went on left the paused call's page listeners in place. Both calls
// heard the one download, the host (which hands a file over once) gave it to the paused call, and the live call waited out
// the time limit for a file it never got: "The file took too long to download".
const test = require("node:test");
const assert = require("node:assert");
const { EventEmitter } = require("node:events");
const { pageListeners } = require("../../app/tabs");

function fakePage() {
  const pg = new EventEmitter();
  pg.closed = false;
  pg.isClosed = () => pg.closed;
  return pg;
}

test("the call that carries on after a pause is the only one that hears a download, on every open tab", () => {
  const first = fakePage(), second = fakePage(), gone = fakePage();
  const heard = [];
  const paused = pageListeners((_pg, on) => on("download", (d) => heard.push(["paused", d])));
  [first, second, gone].forEach(paused);
  gone.closed = true;

  const live = pageListeners((_pg, on) => { on("download", (d) => heard.push(["live", d])); on("dialog", () => {}); });
  paused.release().forEach(live);
  live(first); // the run's own page, attached again as every call does

  first.emit("download", "a");
  second.emit("download", "b");
  assert.deepStrictEqual(heard, [["live", "a"], ["live", "b"]]);
  assert.strictEqual(first.listenerCount("dialog"), 1);
  assert.strictEqual(gone.listenerCount("dialog"), 0, "a closed tab is not taken over");
});

test("the server takes the paused call's listeners over before it attaches its own", () => {
  const src = require("fs").readFileSync(require.resolve("../../app/server.js"), "utf8");
  const body = src.slice(src.indexOf("_attachPageListeners = pageListeners("), src.indexOf('_context.on("page", _attachPageListeners)'));
  const takeOver = body.indexOf("_park.attachPageListeners.release().forEach(_attachPageListeners)");
  assert.ok(takeOver > 0 && takeOver < body.lastIndexOf("_attachPageListeners(page)"));
  assert.ok(!/\bpg\.on\(/.test(body), "a listener added past `on` would outlive its call");
});
