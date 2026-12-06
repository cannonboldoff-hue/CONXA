// raw CDP input on the recording page; each send bounded
import { createRequire } from "node:module";
const { chromium } = createRequire("file:///C:/Users/kiran/Desktop/Conxa/runtime/package.json")("playwright");
const [port, json] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const p = b.contexts().flatMap((c) => c.pages()).filter((x) => !/localhost:517/.test(x.url())).pop();
const cs = await p.context().newCDPSession(p);
const T = (pr, n = 6000) => Promise.race([pr, new Promise((_, r) => setTimeout(() => r(new Error("timeout")), n))]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await p.evaluate(() => { window.__m = null; addEventListener("mousemove", (e) => { window.__m = [e.clientX, e.clientY]; }, true); });
for (const t of [[300, 300]]) await T(cs.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: t[0], y: t[1] }));
await sleep(300);
const m = await p.evaluate(() => window.__m);
const K = m ? 300 / m[0] : 1;
console.log("scale", K.toFixed(4), JSON.stringify(m));
for (const s of JSON.parse(json)) {
  try {
    if (s.goto) await T(p.goto(s.goto), 20000);
    else if (s.click) {
      const [x, y] = await p.evaluate((sel) => { const e = document.querySelector(sel) || [...document.querySelectorAll("a,button")].find((a) => a.innerText.trim() === sel); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, s.click);
      await sleep(300);
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await T(cs.send("Input.dispatchMouseEvent", { type, x: x * K, y: y * K, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 }));
    } else if (s.type) { for (const ch of s.type) { await T(cs.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch })); await T(cs.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch })); await sleep(30); } }
    else if (s.enter) { await T(cs.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: String.fromCharCode(13) })); await T(cs.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 })); }
    else if (s.insert) await T(cs.send("Input.insertText", { text: s.insert }));
    else if (s.wait) await sleep(s.wait);
    else if (s.js) console.log("js", JSON.stringify(await p.evaluate(s.js)).slice(0, 800));
    console.log("ok", JSON.stringify(s).slice(0, 60), p.url());
  } catch (e) { console.log("ERR", JSON.stringify(s).slice(0, 60), e.message.split("\n")[0]); }
}
process.exit(0);
