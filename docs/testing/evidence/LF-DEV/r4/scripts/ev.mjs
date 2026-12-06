import { createRequire } from "node:module";
const { chromium } = createRequire("C:/Users/kiran/Desktop/Conxa/runtime/package.json")("playwright");
const [port, code] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const st = b.contexts().flatMap(c => c.pages()).find(p => /localhost:517\d|^app:|^file:/.test(p.url())) ?? b.contexts()[0].pages()[0];
console.log(st.url());
console.log(JSON.stringify(await st.evaluate(code), null, 1));
await b.close().catch(()=>{}); process.exit(0);
