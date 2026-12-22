// Run the scripted Medium cases one by one. Usage: node run-all.mjs <cdpPort> [--changed] [--runs-only] [--runs=N] [MW1a MR3c ...]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verdictLine } from "../easy/summary.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const [port, ...rest] = process.argv.slice(2);
if (!port) { console.log("usage: node run-all.mjs <cdpPort> [--changed] [--runs-only] [--runs=N] [case...]"); process.exit(2); }
const flags = rest.filter((a) => a.startsWith("--"));
const asked = rest.filter((a) => !a.startsWith("--"));
// MW cases first: recovery cases reuse their workflows.
const all = fs.readdirSync(here).filter((f) => /^M[WR]\d[a-c]\.mjs$/.test(f)).map((f) => f.slice(0, -4))
  .sort((a, b) => b[1].localeCompare(a[1]) || a.localeCompare(b));
const cases = asked.length ? asked : all;
const env = { ...process.env, QA_SINCE: new Date().toISOString().replace(/\D/g, "").slice(0, 14), QA_FRESH: flags.includes("--runs-only") ? "" : cases.join() };
let bad = 0;
for (const id of cases) {
  const r = spawnSync("node", [path.join(here, `${id}.mjs`), port, ...flags], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) bad = 1;
  console.log(verdictLine(id, r));
}
process.exit(bad);
