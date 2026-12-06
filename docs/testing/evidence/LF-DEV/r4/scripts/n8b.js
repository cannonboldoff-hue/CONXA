const {session,run}=require("./run3.js");const {nodestr}=require("./lib.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
const loopEl=ex=>{const body=ex.filter(s=>s.type==="click"&&!s.destructive);const nav=ex.filter(s=>s.type==="navigate");return [...nav,{type:"for_each",as:"it",items:"items",max_iterations:5,steps:body}]};
const loopSel=ex=>{const nav=ex.filter(s=>s.type==="navigate"),body=ex.filter(s=>s.type==="select");return [...nav,{type:"for_each",as:"it",items:"items",max_iterations:5,steps:body}]};
(async()=>{
 let se=session("lf-el",{q:{t:"Save changes",pay:""},mutate:ex=>loopEl(nodestr(ex))});
 await run(se,{inputs:{items:["a","b"]},ask:true,tag:"loop-el"});
 se=session("lf-pick1",{mutate:loopSel});
 await run(se,{inputs:{items:["a","b"],[INP]:"Mumbai"},ask:true,tag:"loop-pick-near"});
 await run(se,{inputs:{items:["a","b"],[INP]:"QR Recent"},ask:true,tag:"loop-pick-exact"});
 process.exit(0)})();
