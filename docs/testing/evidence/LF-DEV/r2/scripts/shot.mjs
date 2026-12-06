import { createRequire } from "node:module";
const { chromium } = createRequire("file:///C:/Users/kiran/Desktop/Conxa/runtime/package.json")("playwright");
const [port, cmd, ...a] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const p = b.contexts().flatMap((c) => c.pages()).find((x) => /localhost:517/.test(x.url()));
if (cmd === "shot") { await p.screenshot({ path: a[0] }); console.log("saved", a[0]); }
else if (cmd === "main") { console.log((await p.evaluate(() => (document.querySelector("main")||document.body).innerText)).replace(/\n{2,}/g,"\n").slice(0, +a[0]||3000)); }
else if (cmd === "btns") { console.log(JSON.stringify(await p.evaluate(() => [...document.querySelectorAll("main button, main a, [role=dialog] button")].map(x=>(x.getAttribute("aria-label")||x.innerText||"").trim()).filter(Boolean).slice(0,60)))); }
else if (cmd === "click") { const el = p.getByRole("button",{name:new RegExp(a[0],"i")}).first(); await el.click({timeout:8000}); console.log("clicked"); }
else if (cmd === "clicktext") { await p.getByText(a[0],{exact:false}).first().click({timeout:8000}); console.log("clicked text"); }
else if (cmd === "hash") { await p.evaluate((h)=>{location.hash=h}, a[0]); console.log("hash", a[0]); }
else if (cmd === "url") console.log(p.url());
else if (cmd === "eval") console.log(JSON.stringify(await p.evaluate(a.join(" "))));
process.exit(0);
