const {session,run}=require("./run3.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
const I=v=>({[INP]:v});
(async()=>{
 let se=session("lf-pick1");
 await run(se,{inputs:I("Maharastra"),ask:true,tag:"slip-w"});
 await run(se,{inputs:I("Maharastra"),ask:false,tag:"slip-u"});
 await run(se,{inputs:I("Maharastra"),ask:true,tag:"slip-w2"});
 await run(se,{inputs:I("Maharshra"),ask:true,tag:"slip2-w"});
 await run(se,{inputs:I("Maharshra"),ask:false,tag:"slip2-u"});
 await run(se,{inputs:I("QR Recent"),ask:true,tag:"exact"});
 await run(se,{inputs:I("Item 27"),ask:true,tag:"item27"});
 await run(se,{inputs:I("<10"),ask:true,tag:"lt10"});
 await run(se,{inputs:I("$100"),ask:true,tag:"usd100"});
 await run(se,{inputs:I("C#"),ask:true,tag:"csharp"});
 process.exit(0)})();
