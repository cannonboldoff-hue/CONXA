const {session,run}=require("./run3.js");
(async()=>{
 let se=session("lf-el",{q:{t:"Save",t2:"Save"}});
 await run(se,{ask:true,tag:"twins-w"});
 await run(se,{ask:false,tag:"twins-u"});
 await run(se,{ask:true,tag:"twins-w2"});
 await run(se,{ask:true,scheduled:true,tag:"twins-sched"});
 se=session("lf-el",{q:{t:"Save draft",t2:"Save final"}});
 await run(se,{ask:true,tag:"tie-w"});
 await run(se,{ask:true,tag:"tie-w2"});
 await run(se,{ask:false,tag:"tie-u"});
 await run(se,{ask:true,answer:"Save final",tag:"tie-answer"});
 await run(se,{ask:true,tag:"tie-nextrun"});
 await run(se,{ask:false,scheduled:true,tag:"tie-nextrun-sched"});
 se=session("lf-el",{q:{t:"Save draft",t2:"Save final"}});
 await run(se,{ask:true,answer:"__stop__",tag:"tie-none"});
 se=session("lf-el",{});    // clean single Save
 await run(se,{ask:true,tag:"clean"});
 se=session("lf-el",{q:{t:"Save changes"}});
 await run(se,{ask:true,tag:"renamed-w"});
 await run(se,{ask:false,tag:"renamed-u"});
 process.exit(0)})();
