"use strict";
// A scheduled run's files are copied to Downloads/Conxa/<workflow>, and the run's text names the copies.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { copySavedFiles } = require("../../app/schedule/scheduler_daemon");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-saved-"));
const source = path.join(tmp, "a.txt");
fs.writeFileSync(source, "x");
const text = `Done.\nDownloaded files:\n  ${source}\n  ${path.join(tmp, "missing.txt")}\n(run_id: r1)`;
const downloads = path.join(tmp, "Downloads");
const own = path.join(downloads, "Conxa", "Sales- July-Aug");

const out = copySavedFiles(text, "Sales: July/Aug.", downloads);
assert.strictEqual(fs.readFileSync(path.join(own, "a.txt"), "utf8"), "x");
assert.ok(out.includes(`  ${path.join(own, "a.txt")}\n  ${path.join(tmp, "missing.txt")}\n(run_id: r1)`));
copySavedFiles(text, "Sales: July/Aug.", downloads);
assert.ok(fs.existsSync(path.join(own, "a (2).txt")), "a second run keeps the first copy");
assert.strictEqual(copySavedFiles("Done.", "x", downloads), "Done.");

fs.rmSync(tmp, { recursive: true, force: true });
console.log("test_scheduler_saved_files: ok");
