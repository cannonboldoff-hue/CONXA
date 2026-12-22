// Extra check for the M3 list rules, not a case of its own: a row that fails while running must not stop the others.
// Uses the approved read-only workflow of Easy W6 (run ../easy/W6.mjs first). Usage: node list-badrow.mjs <cdpPort>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { connect, fail } from "./md.mjs";
import { runList } from "./helpers.mjs";

const stamp = Date.now();
const name = JSON.parse(fs.readFileSync(new URL("../easy/state.json", import.meta.url), "utf8")).W6;
const file = path.join(os.tmpdir(), `mw3-badrow-${stamp}.csv`);
fs.writeFileSync(file, `Search word\ndracula\nzzqxjvqa${stamp}\nemma\n`);
const app = await connect(process.argv[2]);
try {
  const { journal } = await runList(app, { name, file, columns: [[/./, "Search word"]] });
  const states = Object.values(journal.rows).map((r) => r.state).join();
  if (states !== "done,failed,done") fail(`rows ended ${states}`);
  console.log(`list-badrow PASS ${states}`);
} catch (e) {
  console.log(`list-badrow FAIL ${e.message.split("\n")[0]}`);
  process.exitCode = 1;
}
await app.browser.close();
