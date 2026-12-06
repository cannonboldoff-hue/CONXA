const {session,run}=require("./run3.js");
(async()=>{
 const noscroll=ex=>ex.filter(s=>s.type!=="scroll");
 let se=session("lf-inf",{q:{v:null}});
 await run(se,{tag:"clean",ask:true});
 await run(se,{tag:"clean2",ask:true});
 se=session("lf-inf",{mutate:noscroll});
 await run(se,{tag:"noscroll",ask:true});
 await run(se,{tag:"noscroll2",ask:true});
 await run(se,{tag:"noscroll-unw",ask:false});
 process.exit(0)})();
