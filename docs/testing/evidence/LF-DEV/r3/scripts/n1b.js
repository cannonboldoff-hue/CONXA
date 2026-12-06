const {session,run}=require("./run3.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
const I=v=>({[INP]:v});
(async()=>{
 const se=session("lf-pick1");
 await run(se,{inputs:I("Maharastra"),ask:true,tag:"slip-rep2"});
 await run(se,{inputs:I("Recent QR"),ask:true,tag:"reorder"});
 await run(se,{inputs:I("Recent QR"),ask:false,tag:"reorder-unwatched"});
 await run(se,{inputs:I("Maharastra"),ask:false,tag:"slip-unwatched"});
 process.exit(0)})();
