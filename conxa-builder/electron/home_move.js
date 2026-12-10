"use strict";
/**
 * One-time move of the app's folder from ~/.conxa-build-studio[-dev] to ~/.conxa[-dev].
 * All or nothing: if any entry cannot move, everything already moved goes back and the old folder is used
 * for this launch (the next launch tries again). Saved files that hold the old absolute path are rewritten.
 */
const fs = require("fs");
const path = require("path");

const OLD_NAMES = { ".conxa": ".conxa-build-studio", ".conxa-dev": ".conxa-build-studio-dev" };

function jsonFilesUnder(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) jsonFilesUnder(p, out);
    else if (e.name.endsWith(".json")) out.push(p);
  }
  return out;
}

function rewritePaths(newHome, oldHome) {
  const esc = (p) => JSON.stringify(p).slice(1, -1);
  const pairs = [[esc(oldHome), esc(newHome)], [oldHome, newHome]];
  let accounts = [];
  try { accounts = fs.readdirSync(path.join(newHome, "accounts")); } catch { return; }
  for (const acc of accounts) {
    for (const sub of ["groups", path.join("kv", "groups"), path.join("kv", "skill_pack_meta")]) {
      for (const f of jsonFilesUnder(path.join(newHome, "accounts", acc, "data", sub))) {
        try {
          const before = fs.readFileSync(f, "utf8");
          const after = pairs.reduce((s, [a, b]) => s.split(a).join(b), before);
          if (after !== before) fs.writeFileSync(f, after);
        } catch { /* one unreadable file never stops the move */ }
      }
    }
  }
}

/** Returns the folder to use this launch: `studioHome` after a full move (or when there is nothing to move), else the old one. */
function moveOldHome(studioHome) {
  const oldName = OLD_NAMES[path.basename(studioHome)];
  if (!oldName) return studioHome;
  const oldHome = path.join(path.dirname(studioHome), oldName);
  if (!fs.existsSync(oldHome)) return studioHome;
  const moved = [];
  try {
    fs.mkdirSync(studioHome, { recursive: true });
    for (const name of fs.readdirSync(oldHome)) {
      const to = path.join(studioHome, name);
      if (fs.existsSync(to)) throw new Error(`${name} already exists`);
      fs.renameSync(path.join(oldHome, name), to);
      moved.push(name);
    }
  } catch {
    for (const name of moved.reverse()) {
      try { fs.renameSync(path.join(studioHome, name), path.join(oldHome, name)); } catch { /* nothing more to do */ }
    }
    return oldHome;
  }
  rewritePaths(studioHome, oldHome);
  try { fs.rmdirSync(oldHome); } catch { /* not empty: leave it */ }
  return studioHome;
}

module.exports = { moveOldHome };
