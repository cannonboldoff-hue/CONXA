"use strict";
// A closed notebook is still read for a late success message. That must not make it listen to the page again: nothing
// would ever take those listeners off.
const test = require("node:test");
const assert = require("node:assert");
const { EventEmitter } = require("node:events");
const evidence = require("../../app/proof/evidence");

test("a closed notebook still reads new words, and listens to nothing", async () => {
  let regions = [];
  const page = Object.assign(new EventEmitter(), { url: () => "https://app.test/", evaluate: async () => ({ busyCount: 0, regions }) });
  const nb = await evidence.open({ page, pagesOf: () => [page] });
  assert.ok(page.listenerCount("request") > 0);
  nb.close();
  regions = ["Lead was created"];
  await nb.sample();
  assert.deepStrictEqual(nb.seenNew(), ["Lead was created"]);
  assert.strictEqual(page.listenerCount("request"), 0);
});
