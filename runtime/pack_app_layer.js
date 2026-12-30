"use strict";
// Joins each folder of parts back into its entry file before the app layer is protected: app/run/*.js into run.js, and
// so on for every folder app/<name>/ that has an app/<name>.js. The protection adds about 4 ms of start-up to every file
// it touches, whatever the size, so the source may have many small files but the shipped layer should not.
//
// Usage: node pack_app_layer.js <out dir>   -> <out>/app/** and <out>/app-layer-files.json (the files to protect, and
// the assets that ship as they are).
// Used by build-runtime-app.yml and scripts/build-app-local.ps1. Modules still load in the same order, one time each.

const fs = require("fs");
const path = require("path");

const APP = path.join(__dirname, "app");
const REQUIRE_RE = /\brequire\("(\.\.?\/[^"]+)"\)/g;

const targetOf = (from, id) => {
  const t = path.posix.join(path.posix.dirname(from), id);
  return /\.js(on)?$/.test(t) ? t : `${t}.js`;
};

// -> { files: [{ name, profile, source }] }; throws when a folder cannot be joined safely.
function pack(files, app = APP) {
  const read = (name) => fs.readFileSync(path.join(app, name), "utf8").replace(/\r\n/g, "\n");
  const profile = new Map(files.map((f) => [f.name, f.profile]));
  const ownerOf = (name) => {
    const entry = name.includes("/") ? `${name.split("/")[0]}.js` : name;
    return profile.has(entry) ? entry : name;
  };
  const parts = new Map(); // entry -> its parts
  for (const { name } of files) {
    const owner = ownerOf(name);
    if (owner === name) continue;
    if (profile.get(name) !== profile.get(owner)) throw new Error(`${name} and ${owner} have different profiles`);
    parts.set(owner, [...(parts.get(owner) || []), name]);
  }
  const rewrite = (name) => read(name).replace(REQUIRE_RE, (_, id) => {
    const target = targetOf(name, id);
    if (profile.has(target) && ownerOf(target) !== target) {
      if (ownerOf(target) !== ownerOf(name)) throw new Error(`${name} loads ${target} past its entry file ${ownerOf(target)}`);
      return `__part(${JSON.stringify(target)})`;
    }
    if (target === ownerOf(name) && target !== name) throw new Error(`${name} loads its own entry file`);
    const from = path.posix.relative(path.posix.dirname(ownerOf(name)), target); // from where this code will be
    return `require(${JSON.stringify(from.startsWith("../") ? from : `./${from}`)})`;
  });
  return files.filter((f) => ownerOf(f.name) === f.name).map(({ name, profile: p }) => {
    if (!parts.has(name)) return { name, profile: p, source: rewrite(name) };
    const body = (n) => `${JSON.stringify(n)}: function (module, exports, __dirname) {\n${rewrite(n).replace(/^#!.*\n/, "")}\n}`;
    return { name, profile: p, source: `"use strict";
const __parts = {
${[name, ...parts.get(name)].map(body).join(",\n")}
};
const __loaded = {};
function __part(name) {
  if (__loaded[name]) return __loaded[name].exports;
  const m = __loaded[name] = name === ${JSON.stringify(name)} ? module : { exports: {} };
  const folder = name.lastIndexOf("/");
  __parts[name].call(m.exports, m, m.exports, folder < 0 ? __dirname : __dirname + "/" + name.slice(0, folder));
  return m.exports;
}
__part(${JSON.stringify(name)});
` };
  });
}

if (require.main === module) {
  const out = path.resolve(process.argv[2] || "");
  if (!process.argv[2]) { console.error("usage: node pack_app_layer.js <out dir>"); process.exit(2); }
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "app-layer-files.json"), "utf8"));
  const packed = pack(manifest.files);
  for (const f of packed) {
    const dest = path.join(out, "app", f.name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, f.source);
  }
  for (const name of manifest.assets) fs.copyFileSync(path.join(APP, name), path.join(out, "app", name));
  fs.writeFileSync(path.join(out, "app-layer-files.json"),
    JSON.stringify({ files: packed.map(({ name, profile }) => ({ name, profile })), assets: manifest.assets }, null, 2) + "\n");
  console.log(`packed ${manifest.files.length} modules into ${packed.length} files`);
}

module.exports = { pack };
