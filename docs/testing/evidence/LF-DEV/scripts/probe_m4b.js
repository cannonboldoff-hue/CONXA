const s=require("C:/Users/kiran/Desktop/Conxa/runtime/app/scheduler_store.js"),fs=require("fs"),os=require("os"),path=require("path");
const st=s.createStore({dataDir:fs.mkdtempSync(path.join(os.tmpdir(),"sch-")),getSessionKeyFn:async()=>"00".repeat(32)});
(async()=>{for(const c of ["0 9 31 2 *","- - - - -","99 99 99 99 99"]){try{const r=await st.create({slug:"x",cron:c});console.log(JSON.stringify(c),"ACCEPTED id",r.id,"next_run_at",r.next_run_at)}catch(e){console.log(JSON.stringify(c),"refused:",e.message)}}})();
