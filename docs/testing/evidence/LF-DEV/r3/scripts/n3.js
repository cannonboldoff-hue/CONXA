const {session,run}=require("./run3.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
const I=v=>({[INP]:v});
const destr=ex=>{ex.forEach(s=>{if(s.type==="select")s.destructive=true});return ex};
(async()=>{
 // the select ITSELF is irreversible
 let se=session("lf-pick1",{mutate:destr});
 await run(se,{inputs:I("QR Recent"),ask:true,tag:"d-exact"});
 await run(se,{inputs:I("Mumbai"),ask:true,tag:"d-near-watched"});
 await run(se,{inputs:I("QR"),ask:true,tag:"d-tie-watched"});
 await run(se,{inputs:I("Recent QR"),ask:true,tag:"d-reorder-watched"});
 // ELEMENTS: lf-el = click "Save" (before irreversible), click "Pay now" (irreversible)
 se=session("lf-el");
 await run(se,{tag:"e-clean",ask:true});
 await run(se,{tag:"e-case",ask:true});
 process.exit(0)})();
