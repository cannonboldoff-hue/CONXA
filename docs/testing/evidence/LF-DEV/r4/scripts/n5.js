const {session,run}=require("./run3.js");const {nodestr}=require("./lib.js");
const T=(pack,t,t2,tag,extra={})=>{const q={t,pay:""};if(t2)q.t2=t2;return[session(pack,{q,mutate:nodestr}),tag,extra]};
(async()=>{
 // lf-num recorded "Open item 27"
 for(const [t,t2,tag] of [["Open item 3",null,"num-item3"],["Open item 2","Open item 3","num-item2and3"],["Open item 27",null,"num-exact"],["Open item 27 now",null,"num-27now"]]){
  const [se]=T("lf-num",t,t2,tag);
  await run(se,{ask:true,tag:tag+"-w"}); await run(se,{ask:false,tag:tag+"-u"});
 }
 // symbols
 for(const [pack,t,tag] of [["lf-sym",">10","sym-gt10"],["lf-sym","<10","sym-lt10-exact"],["lf-sym2","₹100","sym-inr"],["lf-sym3","C","sym-c"],["lf-sym3","C#","sym-csharp-exact"],["lf-sym3","C++","sym-cpp"]]){
  const [se]=T(pack,t,null,tag);
  await run(se,{ask:true,tag:tag+"-w"});
 }
 // volatile name (OD-3)
 for(const t of ["Inbox (275)","Inbox (9)","Inbox"]){
  const [se]=T("lf-vol",t,null,"vol");
  await run(se,{ask:true,tag:"vol-"+t.replace(/\W+/g,"_")+"-w"});
 }
 process.exit(0)})();
