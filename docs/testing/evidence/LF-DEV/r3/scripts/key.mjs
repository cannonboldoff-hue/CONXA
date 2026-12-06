import { createRequire } from "node:module";
const { chromium } = createRequire("C:/Users/kiran/Desktop/Conxa/runtime/package.json")("playwright");
const [port, key, ph] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const st = b.contexts().flatMap(c => c.pages()).find(p => /localhost:517\d|^app:|^file:/.test(p.url()));
if (ph) await st.getByPlaceholder(new RegExp(ph)).first().focus();
await st.keyboard.press(key); console.log("pressed", key);
await b.close().catch(()=>{}); process.exit(0);
