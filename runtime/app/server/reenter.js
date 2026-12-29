"use strict";
// What lower modules call back into, set once from above: the tool handler (so no module imports it in a cycle) and the
// MCP server.

let handler;
let mcpServer;
function setHandler(fn) { handler = fn; }
function setServer(server) { mcpServer = server; }
function getServer() { return mcpServer; }
function _handleTool(name, args, extra) { return handler(name, args, extra); }

module.exports = { setHandler, setServer, getServer, _handleTool };
