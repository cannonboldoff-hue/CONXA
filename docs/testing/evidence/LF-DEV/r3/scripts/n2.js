const {session,run}=require("./run3.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
const I=v=>({[INP]:v});
(async()=>{
 let se=session("lf-pick");   // select, then "Pay now" (irreversible)
 await run(se,{inputs:I("QR Recent"),ask:true,tag:"s-exact"});
 await run(se,{inputs:I("Mumbai"),ask:true,tag:"s-near-watched"});
 await run(se,{inputs:I("Mumbai"),ask:true,answer:"Mumbai City",tag:"s-near-answer"});
 await run(se,{inputs:I("Mumbai"),ask:true,tag:"s-near-nextrun"});
 se=session("lf-pick");
 await run(se,{inputs:I("Mumbai"),ask:false,tag:"s-near-unwatched"});
 await run(se,{inputs:I("Mumbai"),ask:true,scheduled:true,tag:"s-near-scheduled"});
 await run(se,{inputs:I("QR"),ask:true,tag:"s-tie-watched"});
 await run(se,{inputs:I("QR"),ask:false,tag:"s-tie-unwatched"});
 await run(se,{inputs:I("<10"),ask:true,tag:"s-lt10"});
 await run(se,{inputs:I("$100"),ask:true,tag:"s-usd100"});
 await run(se,{inputs:I("C#"),ask:true,tag:"s-csharp"});
 await run(se,{inputs:I("Item 27"),ask:true,tag:"s-item27"});
 process.exit(0)})();
