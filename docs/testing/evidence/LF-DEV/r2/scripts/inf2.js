const r=require("./run.js");
(async()=>{
 await r("lf-inf","noscroll",{},{tag:"noscroll",mutate:ex=>ex.filter(s=>s.type!=="scroll")});
 process.exit(0)})()
