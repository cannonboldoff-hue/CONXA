"use strict";
// EXEC-74 b: two first calls at launch must share one runtime process.
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("module");

let spawns = 0;
let failNext = false;
const client = { callTool: async () => ({ content: [{ text: "ok" }] }), close: async () => {} };

const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "../vendor/opencode/mcp/stdio") {
    return {
      connectStdio: async () => {
        spawns += 1;
        await new Promise((r) => setTimeout(r, 5));
        if (failNext) { failNext = false; throw new Error("spawn failed"); }
        return { client, transport: {} };
      },
      toolText: (res) => res.content[0].text,
    };
  }
  if (request === "./runtime_path") return { resolveRuntimeCommand: () => ({ command: "conxa-runtime", args: [] }) };
  return realLoad.call(this, request, ...rest);
};
const mcp = require("../mcp_client");
Module._load = realLoad;

test("a failed start is not kept: the next call starts again", async () => {
  failNext = true;
  await assert.rejects(mcp.callTool("list_skills"), /spawn failed/);
  assert.equal(await mcp.callTool("list_skills"), "ok");
  assert.equal(spawns, 2);
  await mcp.stopEngine();
});

test("concurrent first calls start one runtime", async () => {
  spawns = 0;
  assert.deepEqual(await Promise.all([mcp.callTool("list_skills"), mcp.callTool("get_execution_status")]), ["ok", "ok"]);
  assert.equal(spawns, 1);
  await mcp.stopEngine();
});
