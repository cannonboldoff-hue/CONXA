// Round 3 harness. node run3.js ... or require. One session = one CONXA_DIR + data dir shared by several runs (saved picks persist).
const fs=require("fs"),os=require("os"),path=require("path"),{spawn}=require("child_process");
const repo="C:/Users/kiran/Desktop/Conxa",S=__dirname,RT=path.join(repo,"runtime"),LOG="C:/Users/kiran/AppData/Local/Temp/claude/s/811832342249/scratchpad/r3w/lf.log",EV=path.join(repo,"docs/testing/evidence/LF-DEV/r4");
function find(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory()){const r=find(p);if(r)return r}else if(e.name==="execution.json")return d}}
function copyDir(a,b){fs.mkdirSync(b,{recursive:true});for(const e of fs.readdirSync(a,{withFileTypes:true})){const s=path.join(a,e.name),d=path.join(b,e.name);e.isDirectory()?copyDir(s,d):fs.copyFileSync(s,d)}}
// opt.q: query params set on every navigate url (value null = delete); opt.mutate(ex)->ex; opt.inputs (declared) names
function session(name,opt={}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"conxa-lf3-")),conxaDir=path.join(tmp,".conxa"),dataDir=path.join(tmp,"data");
 fs.mkdirSync(path.join(dataDir,"cache","sessions"),{recursive:true});fs.mkdirSync(path.join(dataDir,"logs"),{recursive:true});
 const WS="lf",ws=path.join(conxaDir,"skill-packs",WS);fs.mkdirSync(ws,{recursive:true});
 fs.writeFileSync(path.join(ws,"pack.json"),JSON.stringify({workspace_id:WS,display_name:"LF",skill_pack_version:"0.0.1",required_runtime:">=1.0.0",target_url:"",protected_url:"",skills:[name],groups:[{id:"g",name:"f",apps:[]}],tracking:{enabled:false}}));
 const ver=path.join(ws,"_default",name,"v0.0.1");copyDir(find(path.join(S,"packs",name)),ver);
 let ex=JSON.parse(fs.readFileSync(path.join(ver,"execution.json")));
 for(const s of ex)if(s.type==="navigate"){const u=new URL(s.url);for(const[k,v]of Object.entries(opt.q||{}))v===null?u.searchParams.delete(k):u.searchParams.set(k,v);s.url=u.toString()}
 if(opt.mutate)ex=opt.mutate(ex);
 fs.writeFileSync(path.join(ver,"execution.json"),JSON.stringify(ex,null,2));
 if(fs.existsSync(path.join(ver,"input.json")))fs.renameSync(path.join(ver,"input.json"),path.join(ver,"inputs.json"));
 if(opt.inputsJson)fs.writeFileSync(path.join(ver,"inputs.json"),JSON.stringify(opt.inputsJson));
 const sf=JSON.parse(fs.readFileSync(path.join(ver,"structural_fingerprint.json")));
 let inreq=[];try{inreq=JSON.parse(fs.readFileSync(path.join(ver,"inputs.json"))).inputs.filter(i=>!i.optional).map(i=>i.name)}catch(_){}
 fs.writeFileSync(path.join(ver,"manifest.json"),JSON.stringify({slug:name,name,description:name,version:"0.0.1",required_runtime:">=1.0.0",company:WS,target_url:(ex.find(s=>s.type==="navigate")||{}).url||"",inputs_required:inreq,structural_fingerprint:sf,checksum:{}}));
 fs.symlinkSync(ver,path.join(ws,"_default",name,"current"),"junction");
 return{name,tmp,conxaDir,dataDir,WS,ver};
}
// one run in a fresh engine process on a session. o: inputs, ask (answer_popups), scheduled, dry, answer (choice text or "__stop__"), tag
async function run(se,o={}){
 const ms=path.join(os.homedir(),"AppData","Local","ms-playwright");
 const child=spawn(process.execPath,[path.join(RT,"app","server.js")],{cwd:RT,stdio:["pipe","pipe","pipe"],env:{...process.env,CONXA_DIR:se.conxaDir,CONXA_DATA_DIR:se.dataDir,CONXA_SKIP_SELF_UPDATE:"1",CONXA_RECOVERY_PARK_TTL_MS:"120000",PLAYWRIGHT_BROWSERS_PATH:ms,...(o.env||{})}});
 let stderr="",buf="",id=1;const pend=new Map();child.stderr.on("data",d=>stderr+=d);
 child.stdout.on("data",d=>{buf+=d;let n;while((n=buf.indexOf("\n"))>=0){const l=buf.slice(0,n);buf=buf.slice(n+1);let m;try{m=JSON.parse(l)}catch(_){continue}if(m.id&&pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id)}}});
 const send=(method,params)=>new Promise((res,rej)=>{const i=id++;pend.set(i,res);setTimeout(()=>{if(pend.has(i)){pend.delete(i);rej(new Error("timeout"))}},o.timeout||120000);child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:i,method,params})+"\n")});
 const before=fs.existsSync(LOG)?fs.readFileSync(LOG,"utf8").length:0,t0=Date.now();let text="",err="",ask=null,text2="";
 const args={skill:se.name,workspace_id:se.WS,inputs:o.inputs||{},watch:!!o.watch,answer_popups:!!o.ask};
 if(o.scheduled)args._trigger="scheduled";if(o.dry)args.dry_run=true;
 const txt=r=>((r.result&&r.result.content)||[]).filter(x=>x.type==="text").map(x=>x.text).join("\n");
 try{await send("initialize",{protocolVersion:"2024-11-05",capabilities:{},clientInfo:{name:"lf",version:"1"}});
  let r=await send("tools/call",{name:"execute_skill",arguments:args});text=txt(r);if(r.error)err=JSON.stringify(r.error);
  const fk=r.result&&r.result._meta&&r.result._meta["conxa/fork"];
  if(fk){ask={step:fk.step_index,title:fk.title,message:fk.message,choices:(fk.choices||[]).map(c=>c.label||c.id||c)};
   if(o.answer!==undefined){const pick=(fk.choices||[]).find(c=>(c.label||c.id)===o.answer||c.id===o.answer);const choice=pick?pick.id:o.answer;
    const r2=await send("tools/call",{name:"execute_skill",arguments:{...args,resume_from:fk.step_index,review_results:{[String(fk.step_index)]:{choice}}}});text2=txt(r2)}}
 }catch(e){err=e.message}
 const took=Date.now()-t0;await new Promise(r=>setTimeout(r,800));
 const lines=(fs.existsSync(LOG)?fs.readFileSync(LOG,"utf8").slice(before):"").trim().split("\n").filter(Boolean).map(l=>l.replace(/^\S+ /,""));
 const rec=path.join(se.conxaDir,"logs","recovery.log");const recs=fs.existsSync(rec)?fs.readFileSync(rec,"utf8"):"";
 const picks=(()=>{try{const d=path.join(se.dataDir,"picks");return fs.existsSync(d)?fs.readdirSync(d,{recursive:true}).filter(f=>f.endsWith(".json")).map(f=>f+": "+fs.readFileSync(path.join(d,f),"utf8")).join("\n"):""}catch(_){return""}})();
 const tag=`R4-${se.name}-${o.tag||"x"}`;
 fs.writeFileSync(path.join(EV,tag+".txt"),`opts ${JSON.stringify({...o,env:undefined})}\nms ${took} err ${err}\nASK ${JSON.stringify(ask)}\n--- response\n${text}\n--- response after answer\n${text2}\n--- page log\n${lines.join("\n")}\n--- saved picks\n${picks}\n--- recovery.log\n${recs.slice(-5000)}\n--- stderr tail\n${stderr.slice(-2500)}\n`);
 try{child.stdin.end()}catch(_){}await new Promise(r=>setTimeout(r,1200));try{child.kill()}catch(_){}
 console.log(`== ${tag} ${took}ms ${err}\n   page: ${lines.join(" ; ")}\n   ask: ${ask?JSON.stringify(ask).slice(0,420):"-"}\n   resp: ${text.replace(/\s+/g," ").slice(0,380)}${text2?"\n   resp2: "+text2.replace(/\s+/g," ").slice(0,300):""}${picks?"\n   picks: "+picks.replace(/\s+/g," ").slice(0,200):""}`);
 return{text,text2,lines,err,ask,recs,picks};
}
module.exports={session,run};
