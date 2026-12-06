const r=require("./run.js");
(async()=>{
 await r("lf-hover","clean",{},{});
 await r("lf-hover","hidden",{},{tag:"hiddenforever",mutate:ex=>{for(const s of ex)if(s.type==="navigate"){const u=new URL(s.url);u.searchParams.delete("v");u.searchParams.set("mode","hidden-forever");s.url=u.toString()}return ex}});
 await r("lf-inf","clean",{},{});
 process.exit(0)})()
