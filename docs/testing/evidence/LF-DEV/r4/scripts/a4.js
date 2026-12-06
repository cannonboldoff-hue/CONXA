const {session,run}=require("./run3.js");
(async()=>{
 const inp={client_name:"Acme"};
 for(const v of ["clean","reid","renamed","twins","gone"]){
  const se=session("lf-report",{q:{v:v==="clean"?null:v}});
  await run(se,{inputs:inp,ask:true,tag:v});
 }
 for(const [p,v] of [["lf-row","clean"],["lf-row","reorder"],["lf-frames","noshadow"],["lf-frames","clean"]]){
  const se=session(p,{q:{v:v==="clean"?null:v}});
  await run(se,{inputs:{},ask:true,tag:v});
 }
 process.exit(0)})();
