const {session,run}=require("./run3.js");
(async()=>{
 let se=session("lf-el",{q:{t:"Save changes"}});   // recorded "Save"; page now shows "Save changes" (+ Pay now)
 await run(se,{tag:"e-longer-watched",ask:true});
 await run(se,{tag:"e-longer-answer",ask:true,answer:"Save changes"});
 await run(se,{tag:"e-longer-nextrun",ask:true});
 await run(se,{tag:"e-longer-nextrun-unwatched",ask:false,scheduled:true});
 se=session("lf-el",{q:{t:"Save changes"}});
 await run(se,{tag:"e-longer-unwatched",ask:false});
 await run(se,{tag:"e-longer-scheduled",ask:true,scheduled:true});
 await run(se,{tag:"e-longer-dry",ask:true,dry:true});
 await run(se,{tag:"e-longer-none",ask:true,answer:"__stop__"});
 await run(se,{tag:"e-longer-after-none",ask:true});   // nothing saved: asks again
 se=session("lf-el",{q:{t:"SAVE"}});
 await run(se,{tag:"e-upper",ask:true});
 se=session("lf-el",{q:{t:"Save draft",t2:"Save final"}});
 await run(se,{tag:"e-tie-watched",ask:true});
 await run(se,{tag:"e-tie-unwatched",ask:false});
 se=session("lf-el",{q:{t:"Save",t2:"Save"}});
 await run(se,{tag:"e-twins",ask:true});
 se=session("lf-el",{q:{pay:"Pay in full now"}});    // the irreversible step itself renamed
 await run(se,{tag:"e-payrenamed-watched",ask:true});
 se=session("lf-el",{q:{t:"Save changes",pay:"Pay in full now"}});   // both
 await run(se,{tag:"e-both-watched",ask:true,answer:"Save changes"});
 process.exit(0)})();
