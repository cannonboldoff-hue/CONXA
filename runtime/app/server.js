#!/usr/bin/env node
"use strict";
// The MCP server's start-up, in order. The work itself is in server/.
// The bare requires keep each file loading at the same point as before: what loads ahead of --selfcheck still fails it,
// and what loads ahead of the path settings still reads the environment as it was.
require("./http_client");
require("./host_bridge");
require("./host_bridge").hostRequire("semver");
require("./install_identity"); require("./page/accessible_name"); require("./packs/installed_versions"); require("./packs/sync_errors");
require("./sign_in/access_refused"); require("./runs/plan_gate"); require("./page_scripts"); require("./page/page_eval"); require("./sign_in/login_signals");
require("./page/page_status");
const hostBridge = require("./host_bridge");
const { plainCause } = require("./errors");
require("./host_browser"); require("./interpolate"); require("./run_config"); require("./page/page_geometry");

const { CONXA_DIR, CONXA_DATA_DIR, SKILL_PACKS_DIR, CACHE_DIR, LOG_FILE, RUNTIME_VERSION,
  MAX_RECOVERY_TIER, AGENT_RECOVERY_ENABLED } = require("./server/settings");

const _discardAllParksImpl  = require("./recovery/recovery_park").discardAllParks;
require("./recovery/recovery_stage"); require("./runs/agent_span"); require("./runs/run_registry"); require("./runs/host_lock"); require("./runs/run_slot");
const { setBrowsersPath, checkChromiumRevision } = require("./server/chromium_path");

setBrowsersPath();

// ─── 3. Handle CLI flags (--install-playwright, --handle-auth-callback, etc.) ──
const [,, ...cliArgs] = process.argv;
// Fast selfcheck used by the update bat script to verify the new runtime boots cleanly.
if (cliArgs.includes("--selfcheck")) {
  process.exit(0);
}

checkChromiumRevision(cliArgs);

if (cliArgs.includes("--install-playwright")) {
  // Extracted verbatim to cli_installer.js — runs and exits the process.
  require("./server/cli_installer").runInstallPlaywright(CONXA_DIR);
  return; // don't fall through into logger / MCP server setup while install is pending
}

// ─── 4. Logger ────────────────────────────────────────────────────────────────
const { log } = require("./server/logger");

log("info", "runtime_bootstrap", {
  version: RUNTIME_VERSION,
  conxa_dir: CONXA_DIR,
  conxa_data_dir: CONXA_DATA_DIR,
  skill_packs_dir: SKILL_PACKS_DIR,
  cache_dir: CACHE_DIR,
  log_file: LOG_FILE,
});

process.on("uncaughtException",  (e) => log("error", "uncaught", { error: e.message, stack: e.stack }));
process.on("unhandledRejection", (r) => log("error", "unhandled_rejection", { reason: String(r) }));

// ─── 5. Lazy requires (after env setup) ──────────────────────────────────────
let Server;
let StdioServerTransport;
let CallToolRequestSchema;
let ListToolsRequestSchema;
let gracefulShutdown;
let _handleTool;
let _skillToolDefinitions;
let _toolDefinitions;
let SERVER_INSTRUCTIONS;
let loadSkillIndexFromCache;
let startStartupSync;
let setServer;

try {
  ({ Server }               = hostBridge.hostRequire("@modelcontextprotocol/sdk/server/index.js"));
  ({ StdioServerTransport } = hostBridge.hostRequire("@modelcontextprotocol/sdk/server/stdio.js"));
  ({ CallToolRequestSchema, ListToolsRequestSchema } = hostBridge.hostRequire("@modelcontextprotocol/sdk/types.js"));
  require("./packs/skill_loader"); require("./sync"); require("./sign_in/auth_manager"); require("./run");
  ({ gracefulShutdown } = require("./browser"));
  require("./runs/target_hosts"); require("./runs/call_workflow"); require("./tracker"); require("./page/tabs"); require("./runs/policy_gate");
  ({ _handleTool } = require("./server/handle_tool"));
  ({ _skillToolDefinitions, _toolDefinitions } = require("./server/tool_list"));
  ({ SERVER_INSTRUCTIONS } = require("./server/tool_defs"));
  ({ loadSkillIndexFromCache } = require("./server/skill_index"));
  ({ startStartupSync } = require("./server/startup"));
  ({ setServer } = require("./server/reenter"));
} catch (e) {
  log("error", "runtime_bootstrap_failed", { error: e.message, stack: e.stack });
  process.exit(1);
}

loadSkillIndexFromCache();

// ─── 8. MCP server ────────────────────────────────────────────────────────────
const server = new Server(
  { name: "conxa", version: RUNTIME_VERSION },
  { capabilities: { tools: { listChanged: true } }, instructions: SERVER_INSTRUCTIONS }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: _toolDefinitions() }));

server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
  const { name, arguments: args } = req.params;
  log("info", "tool_call", { tool: name });
  try {
    const result = await _handleTool(name, args || {}, extra);
    // A tool with an outputSchema must return structuredContent on every non-error result, including
    // pauses and "nothing extracted yet" runs.
    if (result && !result.isError && !result.structuredContent && name.startsWith("skill_")
        && _skillToolDefinitions().some((t) => t.name === name && t.outputSchema)) {
      result.structuredContent = { outputs: {} };
    }
    return result;
  } catch (e) {
    log("error", "tool_error", { tool: name, error: e.message, stack: e.stack });
    const { summary, detail } = plainCause(e);
    return { content: [{ type: "text", text: `Internal error: ${summary} (${detail})` }], isError: true };
  }
});
setServer(server);

// ─── 10. Connect MCP immediately ─────────────────────────────────────────────
const transport = new StdioServerTransport();
server.connect(transport);
log("info", "mcp_connected", { version: RUNTIME_VERSION, conxa_dir: CONXA_DIR,
  max_recovery_tier: MAX_RECOVERY_TIER, agent_recovery: AGENT_RECOVERY_ENABLED });

startStartupSync();

// ─── 12. Graceful shutdown ────────────────────────────────────────────────────
// RT-3: discard every parked recovery page (potentially one per skill now, not just one) before
// closing browsers, so a watch-mode park's own browser/context is closed cleanly rather than
// left for process exit to abandon.
async function _shutdown() {
  await _discardAllParksImpl(log).catch(() => {});
  await gracefulShutdown();
}
process.on("SIGINT",  () => _shutdown());
process.on("SIGTERM", () => _shutdown());
// Windows callers (e.g. Build Studio's test harness) can't deliver SIGTERM — Popen.terminate()
// there is an unconditional TerminateProcess with no signal handler run. They close stdin first
// instead; react to that the same way so browser.close() still runs before the process exits.
process.stdin.on("end", () => _shutdown());
