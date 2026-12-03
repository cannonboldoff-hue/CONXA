"use strict";
/**
 * Joins the per-chip `latest-mac.yml` files electron-builder writes (one from the Apple Silicon build, one
 * from the Intel build) into one, so the in-app updater on either kind of Mac finds its own download.
 *
 *   node scripts/merge-latest-mac.js <out.yml> <arm64 latest-mac.yml> <x64 latest-mac.yml>
 *
 * electron-updater picks the entry whose file name carries the Mac's chip, so the file lists are simply
 * joined. The top-level path/sha512 (used by very old updaters) come from the first file given.
 */
const fs = require("fs");
const yaml = require("js-yaml");

function merge(docs) {
  const [first, ...rest] = docs;
  const files = [...(first.files || [])];
  for (const doc of rest) {
    if (doc.version !== first.version) {
      throw new Error(`version mismatch: ${first.version} vs ${doc.version}`);
    }
    for (const f of doc.files || []) {
      if (!files.some((x) => x.url === f.url)) files.push(f);
    }
  }
  return { ...first, files };
}

if (require.main === module) {
  const [out, ...inputs] = process.argv.slice(2);
  if (!out || inputs.length < 1) {
    process.stderr.write("usage: merge-latest-mac.js <out.yml> <in.yml>...\n");
    process.exit(2);
  }
  const merged = merge(inputs.map((p) => yaml.load(fs.readFileSync(p, "utf8"))));
  fs.writeFileSync(out, yaml.dump(merged, { lineWidth: -1 }));
}

module.exports = { merge };
