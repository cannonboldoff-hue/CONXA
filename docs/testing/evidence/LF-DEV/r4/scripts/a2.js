const {session,run}=require("./run3.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
const I=v=>({[INP]:v});
(async()=>{
 let se=session("lf-pick1");
 await run(se,{inputs:I("QR Recnt"),ask:true,tag:"slip9-w"});
 await run(se,{inputs:I("QR Recnt"),ask:false,tag:"slip9-u"});
 await run(se,{inputs:I("QR Recnt"),ask:true,answer:"QR Recent",tag:"slip9-ans"});
 await run(se,{inputs:I("Recent QR"),ask:true,tag:"reorder"});
 process.exit(0)})();
