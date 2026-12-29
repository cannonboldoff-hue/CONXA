// node studio_ops.mjs <cdp> <op> ...  ops: fill <css> <text> | clickcss <css> | tours
import { createRequire } from "node:module"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../../../runtime/package.json"))("playwright");
const [port, op, a, b] = process.argv.slice(2);
const br = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const s = br.contexts().flatMap((c) => c.pages()).find((p) => /localhost:517\d/.test(p.url()));
if (op === "fill") await s.locator(a).fill(b);
if (op === "clickcss") await s.locator(a).first().click({ timeout: 8000 });
if (op === "tours") console.log(JSON.stringify(await s.evaluate(() => [...document.querySelectorAll("[data-tour]")].map((e) => e.getAttribute("data-tour") + ":" + (e.innerText || "").slice(0, 30)))));
if (op === "tail") console.log((await s.innerText("body")).slice(-Number(a || 1500)));
await br.close();
