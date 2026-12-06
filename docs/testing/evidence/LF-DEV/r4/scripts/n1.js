const {session,run}=require("./run3.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
const I=v=>({[INP]:v});
(async()=>{
 // lf-pick1: select only (nothing irreversible after)
 let se=session("lf-pick1");
 await run(se,{inputs:I("qr  RECENT"),ask:true,tag:"norm"});
 await run(se,{inputs:I("Maharastra"),ask:true,tag:"slip"});
 await run(se,{inputs:I("Mumbai"),ask:true,answer:"Mumbai City",tag:"near-answer"});
 await run(se,{inputs:I("Mumbai"),ask:true,tag:"near-nextrun"});          // saved: no ask, says so
 await run(se,{inputs:I("Mumbai"),ask:false,tag:"near-unwatched-saved"});  // saved applies unwatched too
 se=session("lf-pick1");
 await run(se,{inputs:I("Mumbai"),ask:false,tag:"near-unwatched"});
 await run(se,{inputs:I("Mumbai"),ask:true,scheduled:true,tag:"near-scheduled"});
 await run(se,{inputs:I("Mumbai"),ask:true,dry:true,tag:"near-dry"});
 await run(se,{inputs:I("QR"),ask:true,answer:"__stop__",tag:"tie-none"});
 await run(se,{inputs:I("QR"),ask:true,tag:"tie-watched"});
 await run(se,{inputs:I("QR"),ask:false,tag:"tie-unwatched"});
 await run(se,{inputs:I("Bank transfer"),ask:true,tag:"bank-watched"});
 await run(se,{inputs:I("Item 27"),ask:true,tag:"item27"});
 await run(se,{inputs:I("Item 2"),ask:true,tag:"item2exact"});
 await run(se,{inputs:I("<10"),ask:true,tag:"lt10"});
 await run(se,{inputs:I("$100"),ask:true,tag:"usd100"});
 await run(se,{inputs:I("C#"),ask:true,tag:"csharp"});
 await run(se,{inputs:I("C"),ask:true,tag:"cexact"});
 process.exit(0)})();
