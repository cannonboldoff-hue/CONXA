"use strict";
/**
 * agent_signin.js — whose workflows this computer downloads.
 *
 * The signed-in Conxa app writes this computer's token here; sync reads it. The token only
 * decides which workflows download. It is not a licence, and no Clerk credential lives here.
 */
const fs = require("fs");
const path = require("path");

function _tokenPath(workspaceId) {
  const dataDir = process.env.CONXA_DATA_DIR || require("../env").resolve().dataDir;
  return path.join(dataDir, "identity", `agent_${String(workspaceId).replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
}

function readToken(workspaceId) {
  try {
    return JSON.parse(fs.readFileSync(_tokenPath(workspaceId), "utf8")).token || null;
  } catch (_) {
    return null;
  }
}

module.exports = { readToken };
