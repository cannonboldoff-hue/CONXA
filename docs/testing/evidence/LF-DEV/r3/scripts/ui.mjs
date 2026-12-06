// node ui.mjs <port> <cmd> [args]: text | click <text> | clickre <regex> | fill <placeholder> <text> | shot <file>
import { createRequire } from "node:module";
const { chromium } = createRequire("C:/Users/kiran/Desktop/Conxa/runtime/package.json")("playwright");
const [port, cmd, ...a] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const pages = b.contexts().flatMap(c => c.pages());
const st = pages.find(p => /localhost:517\d|^app:|^file:/.test(p.url())) ?? pages[0];
try {
 if (cmd==="text") console.log((await st.innerText("body")).replace(/\n{2,}/g,"\n").slice(0, +(a[0]||5000)));
 else if (cmd==="click") { await st.getByText(a.join(" "),{exact:false}).first().click({timeout:8000}); console.log("clicked",a.join(" ")); }
 else if (cmd==="btn") { await st.getByRole("button",{name:new RegExp(a.join(" "),"i")}).first().click({timeout:8000}); console.log("btn",a.join(" ")); }
 else if (cmd==="fill") { await st.getByPlaceholder(a[0]).first().fill(a.slice(1).join(" ")); console.log("filled"); }
 else if (cmd==="shot") { await st.screenshot({path:a[0]}); console.log("shot",a[0]); }
 else if (cmd==="pages") console.log(pages.map(p=>p.url()).join("\n"));
} catch(e){ console.log("ERR",e.message.split("\n")[0]); }
await b.close().catch(()=>{});
process.exit(0);
