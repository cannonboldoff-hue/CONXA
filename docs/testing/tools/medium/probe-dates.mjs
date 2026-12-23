// MD-04 / BUILD-132 live probe of date boxes. Saves nothing, books nothing.
// Usage: node probe-dates.mjs <cdpPort> <stage.mjs|close>. A stage is `export default async ({p, shot, app, sleep}) => {}`.
// The "Google" site tab is opened once and left open between stages; "close" closes it.
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { connect, sleep } from "../easy/lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, "../../evidence/MD-DEV");
const [port, stage] = process.argv.slice(2);
const app = await connect(Number(port));
const studio = app.browser.contexts().flatMap((c) => c.pages()).find((p) => /localhost:517\d|^app:|^file:/.test(p.url()));
let p = app.browser.contexts().flatMap((c) => c.pages()).find((x) => x !== studio && /google\.com/.test(x.url()));
if (stage === "close") {
  await studio.locator("button:visible").filter({ hasText: /^Close$/ }).last().click();
  process.exit(0);
}
if (!p) p = (await app.siteTab("Google", /google\.com/)).page;

// Raw CDP capture (no clip, so the panel keeps its size). Account names and emails are blanked first.
async function shot(name) {
  const set = (v) => p.evaluate((v) => {
    for (const e of document.querySelectorAll("body *")) {
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("");
      if (/\S@\S+\.\w/.test(own) || /^Google Account/.test(e.getAttribute("aria-label") || "")) e.style.visibility = v;
    }
  }, v);
  await set("hidden");
  const cdp = await p.context().newCDPSession(p);
  const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  fs.writeFileSync(path.join(OUT, `BUILD-132-${name}.jpg`), Buffer.from(data, "base64"));
  await cdp.detach();
  await set("");
  console.log("shot", name);
}
const mod = await import(pathToFileURL(path.resolve(stage)));
try { await mod.default({ p, shot, app, sleep }); } catch (e) { console.log("ERR", String(e.stack).slice(0, 1500)); }
process.exit(0);
