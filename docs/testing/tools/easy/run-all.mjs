// Run the scripted Easy cases one by one. Usage: node run-all.mjs <cdpPort> [--runs-only] [--runs=N] [W1 W2 ...]
// Default is full mode (record, build, approve, run) with each case's own number of runs. See README.md.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verdictLine } from "./summary.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const [port, ...rest] = process.argv.slice(2);
if (!port) { console.log("usage: node run-all.mjs <cdpPort> [--runs-only] [--runs=N] [case...]"); process.exit(2); }
const flags = rest.filter((a) => a.startsWith("--"));
const asked = rest.filter((a) => !a.startsWith("--"));
const all = fs.readdirSync(here).filter((f) => /^[WR]\d+\.mjs$/.test(f)).map((f) => f.slice(0, -4))
  .sort((a, b) => b[0].localeCompare(a[0]) || a.slice(1) - b.slice(1)); // W cases first: recovery cases reuse them
const cases = asked.length ? asked : all;
// So that R1, R5 and R9 never test an older build when the case they reuse failed earlier in this pass.
const env = { ...process.env, QA_SINCE: new Date().toISOString().replace(/\D/g, "").slice(0, 14), QA_FRESH: flags.includes("--runs-only") ? "" : cases.join() };
let bad = 0;
for (const id of cases) {
  const r = spawnSync("node", [path.join(here, `${id}.mjs`), port, ...flags], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) bad = 1;
  console.log(verdictLine(id, r));
}
process.exit(bad);
