const fs=require("fs"),t=require("C:/Users/kiran/Desktop/Conxa/runtime/app/tracker.js");
const rows={};for(const f of fs.readdirSync(".").filter(f=>f.startsWith("R-")&&f.endsWith(".txt"))){const s=fs.readFileSync(f,"utf8");const m=s.match(/--- response\n([\s\S]*?)\n--- page log/);if(!m||!/Execution failed|failed/.test(m[1].slice(0,300)))continue;const code=t.mapErrorToCode(new Error(m[1]));const msg=(m[1].match(/failed: ([^\n]{0,90})/)||[])[1]||m[1].slice(0,90);rows[f]=msg}
const ev=[];for(const f of fs.readdirSync(".").filter(f=>f.startsWith("R-"))){const s=fs.readFileSync(f,"utf8");const k=s.match(/"(?:kind|fault_kind|failure_kind)":\s*"([a-z_]+)"/g);if(rows[f])ev.push(f+" | "+(k?[...new Set(k)].join(" "):"no kind")+" | "+rows[f])}
console.log(ev.join("\n"))
