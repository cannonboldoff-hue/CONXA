// fillrun.mjs <cdp> <choice> <company> <notes> : fills the last Run card inputs (select + 2 text) in chat
import { createRequire } from "node:module"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../../../runtime/package.json"))("playwright");
const [port, choice, company, notes] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const s = b.contexts().flatMap((c) => c.pages()).find((p) => /localhost:517\d/.test(p.url()));
const sels = s.locator("main select"); const n = await sels.count();
await sels.nth(n - 1).selectOption(choice);
const txt = s.locator("main input[type=text]:visible"); const m = await txt.count();
console.log(n, m);
await txt.nth(m - 2).fill(company); await txt.nth(m - 1).fill(notes);
await b.close();
