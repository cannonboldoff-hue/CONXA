"use strict";
/**
 * agent_signin.js — who is using this computer, for workflow downloads.
 *
 * A company may require each person to sign in before their workflows are downloaded. The
 * runtime asks the cloud for a short code, the person confirms it in a browser where they are
 * signed in to Conxa, and the runtime keeps the token it gets back. The token only decides
 * which workflows sync; it is not a licence, and no Clerk credential ever lives here.
 *
 * Nothing here blocks a run or a scheduled job: sign-in starts only when a person is present
 * (the installer, or an agent asking what workflows there are).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const httpClient = require("./http_client");
const { loadInstallId } = require("./install_identity");

const _needed = new Map(); // workspace_id -> { packPath }
const _pending = new Map(); // workspace_id -> { userCode, verifyUrl, expiresAt, done: Promise<boolean> }

function _dataDir() {
  return process.env.CONXA_DATA_DIR || require("./env").resolve().dataDir;
}

function _tokenPath(workspaceId) {
  return path.join(_dataDir(), "identity", `agent_${String(workspaceId).replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
}

function readToken(workspaceId) {
  try {
    return JSON.parse(fs.readFileSync(_tokenPath(workspaceId), "utf8")).token || null;
  } catch (_) {
    return null;
  }
}

function saveToken(workspaceId, token, email) {
  const file = _tokenPath(workspaceId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ token, email: email || "" }), { encoding: "utf8", mode: 0o600 });
}

function clearToken(workspaceId) {
  try { fs.unlinkSync(_tokenPath(workspaceId)); } catch (_) {}
}

// Sync calls this with what the cloud answered.
function noteSyncAnswer(workspaceId, packPath, signInRequired) {
  if (signInRequired) _needed.set(workspaceId, { packPath });
  else _needed.delete(workspaceId);
}

function needed() {
  return [..._needed.keys()];
}

// So the next sync downloads at once instead of waiting out its five-minute rest.
function _forgetLastSync(packPath) {
  try {
    const pack = JSON.parse(fs.readFileSync(packPath, "utf8"));
    delete pack.last_synced;
    const tmp = packPath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(pack, null, 2));
    fs.renameSync(tmp, packPath);
  } catch (_) {}
}

async function _post(url, json) {
  const res = await httpClient.postForBuffer(url, { json, timeoutMs: 8000, requireOkStatus: false });
  let body = {};
  try { body = JSON.parse(res.body.toString("utf8")); } catch (_) {}
  return { status: res.statusCode, body };
}

function openBrowser(url) {
  if (!/^https?:\/\//i.test(String(url))) return;
  const [cmd, args] = process.platform === "win32"
    ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
    : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch (_) {}
}

/**
 * Start (or reuse) a sign-in for one workspace. Resolves once the code exists; `done`
 * settles later with true when the person confirmed it.
 */
async function begin(workspaceId, { open = false, onSignedIn = null, wait = null } = {}) {
  const current = _pending.get(workspaceId);
  if (current && current.expiresAt > Date.now()) return current;
  const need = _needed.get(workspaceId);
  if (!need) return null;
  const pack = JSON.parse(fs.readFileSync(need.packPath, "utf8"));
  const endpoint = String(pack.sync_endpoint || "");
  const base = endpoint.slice(0, endpoint.indexOf("/api/"));
  if (!base) return null;
  // The cloud keys the sync token by the slug in the sync URL; the local folder is named after
  // the installer's domain name, which is cosmetic and need not match.
  const m = /\/([^/?]+)\/skill-packs\/delta|\/skill-packs\/([^/?]+)\/delta/.exec(endpoint);
  const cloudSlug = (m && (m[1] || m[2])) || workspaceId;

  const started = await _post(`${base}/api/v1/agent-auth/start`, {
    slug: cloudSlug,
    sync_token: pack.sync_token || "",
    install_id: loadInstallId(_dataDir()),
    device_name: os.hostname().slice(0, 128),
  });
  if (started.status !== 200 || !started.body.device_code) return null;

  const pause = wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const entry = {
    userCode: started.body.user_code,
    verifyUrl: started.body.verify_url,
    expiresAt: Date.now() + Number(started.body.expires_in || 900) * 1000,
    done: null,
  };
  entry.done = (async () => {
    const interval = Number(started.body.interval || 5) * 1000;
    while (Date.now() < entry.expiresAt) {
      await pause(interval);
      let poll;
      try {
        poll = await _post(`${base}/api/v1/agent-auth/token`, { device_code: started.body.device_code });
      } catch (_) {
        continue; // offline for a moment
      }
      if (poll.status === 410) break;
      if (poll.status !== 200 || !poll.body.token) continue;
      saveToken(workspaceId, poll.body.token, poll.body.email);
      _forgetLastSync(need.packPath);
      _needed.delete(workspaceId);
      _pending.delete(workspaceId);
      if (onSignedIn) await onSignedIn(workspaceId);
      return true;
    }
    _pending.delete(workspaceId);
    return false;
  })().catch(() => { _pending.delete(workspaceId); return false; });
  _pending.set(workspaceId, entry);
  if (open) openBrowser(entry.verifyUrl);
  return entry;
}

function signInMessage(entry) {
  return (
    "Sign in to see your workflows. Open " + entry.verifyUrl +
    " and confirm the code " + entry.userCode + ". The workflows appear here once you have confirmed it."
  );
}

// One plain sentence for list_skills, or null when nobody needs to sign in.
async function notice(workspaceId, options = {}) {
  const ids = needed().filter((id) => !workspaceId || id === workspaceId);
  const messages = [];
  for (const id of ids) {
    try {
      const entry = await begin(id, options);
      messages.push(entry ? signInMessage(entry)
        : "Sign in is required to see your workflows, but Conxa could not be reached. Check the connection and ask again.");
    } catch (_) {
      messages.push("Sign in is required to see your workflows, but Conxa could not be reached. Check the connection and ask again.");
    }
  }
  return messages.length ? messages.join(" ") : null;
}

function _reset() { _needed.clear(); _pending.clear(); }

module.exports = {
  readToken, saveToken, clearToken, noteSyncAnswer, needed, begin, notice, signInMessage, openBrowser, _reset,
};
