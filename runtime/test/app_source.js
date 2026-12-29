"use strict";
// The source of an app module as text, for tests that read it: app/<name>.js followed by every file under app/<name>/.
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..", "app");

module.exports = function appSource(name) {
  const dir = path.join(APP, name);
  const parts = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".js")).sort() : [];
  return [`${dir}.js`, ...parts.map((f) => path.join(dir, f))].map((f) => fs.readFileSync(f, "utf8")).join("\n");
};
