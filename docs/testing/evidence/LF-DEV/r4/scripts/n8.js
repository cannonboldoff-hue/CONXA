const {session,run}=require("./run3.js");const {nodestr}=require("./lib.js");
const INP="type_choose_qr_recent_qr_old_cash_maharashtra_mumbai_city_item_2_item_3_item";
const loopEl=ex=>{const body=ex.filter(s=>s.type==="click"&&!s.destructive);const nav=ex.filter(s=>s.type==="navigate");return [...nav,{type:"for_each",as:"it",items:"items",steps:body}]};
const loopSel=ex=>{const nav=ex.filter(s=>s.type==="navigate"),body=ex.filter(s=>s.type==="select");return [...nav,{type:"for_each",as:"it",items:"items",steps:body}]};
(async()=>{
 let se=session("lf-el",{q:{t:"Save changes",pay:""},mutate:ex=>loopEl(nodestr(ex))});
 await run(se,{inputs:{items:["a","b"]},ask:true,tag:"loop-el"});
 se=session("lf-pick1",{mutate:loopSel});
 await run(se,{inputs:{items:["a","b"],[INP]:"Mumbai"},ask:true,tag:"loop-pick-near"});
 await run(se,{inputs:{items:["a","b"],[INP]:"QR Recent"},ask:true,tag:"loop-pick-exact"});
 // J2: unrecorded decision popup, scheduled run
 se=session("lf-report",{q:{v:"confirmclose"}});
 await run(se,{inputs:{client_name:"Acme"},ask:true,scheduled:true,tag:"J2-confirmclose-scheduled"});
 await run(se,{inputs:{client_name:"Acme"},ask:false,tag:"J2-confirmclose-unwatched"});
 // rename onto an irreversible-sounding name
 se=session("lf-el",{q:{t:"Save and delete account",pay:""},mutate:nodestr});
 await run(se,{ask:true,tag:"rename-irrev-watched"});
 await run(se,{ask:false,tag:"rename-irrev-unwatched"});
 se=session("lf-el",{q:{t:"Delete account",pay:""},mutate:nodestr});
 await run(se,{ask:true,tag:"rename-irrev2-watched"});
 // repro 2/2 twins and tie
 se=session("lf-el",{q:{t:"Save",t2:"Save"}});
 await run(se,{ask:true,tag:"twins-rep2"});
 se=session("lf-el",{q:{t:"Save draft",t2:"Save final"}});
 await run(se,{ask:true,tag:"tie-rep2"});
 process.exit(0)})();
