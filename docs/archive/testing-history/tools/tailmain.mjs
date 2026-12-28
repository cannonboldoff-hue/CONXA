// Print the end of the main conversation text. Usage: node tailmain.mjs <cdp> [chars]
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../../../runtime/package.json"))("playwright");
const b = await chromium.connectOverCDP(`http://127.0.0.1:${process.argv[2]}`);
const s = b.contexts().flatMap((c) => c.pages()).find((p) => /localhost:517\d/.test(p.url()));
const n = +process.argv[3] || 2500;
console.log(await s.evaluate((n) => { const m = document.querySelector("main") || document.body; return m.innerText.slice(-n); }, n));
await b.close();
