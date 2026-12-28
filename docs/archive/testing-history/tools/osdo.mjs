// Trusted OS input on the recording page. node osdo.mjs <cdp> click <css> | type <css> <text> | key <sendkeys> | rect <css> | js <expr>
// Calibrated for Studio window at 0,0 1500x900: page(1280 wide) -> pane x0=479,y0=150, scale k=1280/1012.
import { createRequire } from "node:module"; import path from "node:path"; import { fileURLToPath } from "node:url"; import { execFileSync } from "node:child_process";
const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../../../runtime/package.json"))("playwright");
const [port, op, a, ...rest] = process.argv.slice(2);
const br = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const pages = br.contexts().flatMap((c) => c.pages()); const p = pages.filter((x) => !/localhost:517\d/.test(x.url())).pop();
const ps = path.join(here, "osinput.ps1"); const run = (...x) => execFileSync("powershell", ["-NoProfile", "-File", ps, ...x]);
const K = Number(process.env.OSK || 1280 / 1012), X0 = Number(process.env.OSX || 479), Y0 = Number(process.env.OSY || 150);
const sel = (s) => (/^[A-Za-z0-9-]+$/.test(s) ? `[data-practice="${s}"]` : s);
const pos = async (s) => { const r = await p.evaluate((q) => { const e = document.querySelector(q); e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, sel(s)); await new Promise((z) => setTimeout(z, 250)); const r2 = await p.evaluate((q) => { const b = document.querySelector(q).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, sel(s)); return [Math.round(X0 + r2[0] / K), Math.round(Y0 + r2[1] / K)]; };
if (op === "rect") console.log(await pos(a));
else if (op === "js") console.log(JSON.stringify(await p.evaluate(a)));
else {
  run("ensure"); // brings Studio to the front only when something else has it; never disturbs an open select popup
  if (op === "click" || op === "type") { const [x, y] = await pos(a); run("click", String(x), String(y)); console.log("clicked", x, y); }
  if (op === "type") { await new Promise((z) => setTimeout(z, 250)); run("type", rest.join(" ")); }
  if (op === "key") run("key", a);
}
await br.close();
