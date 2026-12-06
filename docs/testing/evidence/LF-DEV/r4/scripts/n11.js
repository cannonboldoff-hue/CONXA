const fs=require("fs"),path=require("path");const {session,run}=require("./run3.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
(async()=>{
 const se=session("lf-pick1");
 await run(se,{inputs:{[INP]:"Mumbai"},ask:true,answer:"Mumbai City",tag:"B14-save"});
 const f=path.join(se.ver,"execution.json");let t=fs.readFileSync(f,"utf8");
 const before=(t.match(/Mumbai City/g)||[]).length;
 fs.writeFileSync(f,t.replace(/Mumbai City/g,"Mumbai Central"));console.log("renamed option occurrences",before);
 await run(se,{inputs:{[INP]:"Mumbai"},ask:true,tag:"B14-saved-label-gone"});
 process.exit(0)})();
