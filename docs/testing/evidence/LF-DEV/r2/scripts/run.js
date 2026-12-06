// node run.js <packname> <variant> [inputsJSON] [tag]  -> runs the pack on ?v=<variant> via runtime/app/server.js
const fs=require("fs"),os=require("os"),path=require("path"),{spawn}=require("child_process");
const repo="C:/Users/kiran/Desktop/Conxa",S=__dirname,RT=path.join(repo,"runtime"),LOG=path.join(S,"lf.log"),EV=path.join(repo,"docs/testing/evidence/LF-DEV/r2");
function find(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory()){const r=find(p);if(r)return r}else if(e.name==="execution.json")return d}}
function copyDir(a,b){fs.mkdirSync(b,{recursive:true});for(const e of fs.readdirSync(a,{withFileTypes:true})){const s=path.join(a,e.name),d=path.join(b,e.name);e.isDirectory()?copyDir(s,d):fs.copyFileSync(s,d)}}
async function runCase(name,variant,inputs={},opt={}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"conxa-lf-")),conxaDir=path.join(tmp,".conxa"),dataDir=path.join(tmp,"data");
 fs.mkdirSync(path.join(dataDir,"cache","sessions"),{recursive:true});fs.mkdirSync(path.join(dataDir,"logs"),{recursive:true});
 const WS="lf",ws=path.join(conxaDir,"skill-packs",WS);fs.mkdirSync(ws,{recursive:true});
 fs.writeFileSync(path.join(ws,"pack.json"),JSON.stringify({workspace_id:WS,display_name:"LF",skill_pack_version:"0.0.1",required_runtime:">=1.0.0",target_url:"",protected_url:"",skills:[name],groups:[{id:"g",name:"f",apps:[]}],tracking:opt.tracking||{enabled:false}}));
 const ver=path.join(ws,"_default",name,"v0.0.1");copyDir(find(path.join(S,"packs",name)),ver);
 let ex=JSON.parse(fs.readFileSync(path.join(ver,"execution.json")));
 for(const s of ex)if(s.type==="navigate"){const u=new URL(s.url);if(variant!=="clean")u.searchParams.set("v",variant);else u.searchParams.delete("v");s.url=u.toString()}
 if(opt.mutate)ex=opt.mutate(ex);
 fs.writeFileSync(path.join(ver,"execution.json"),JSON.stringify(ex,null,2));
 if(fs.existsSync(path.join(ver,"input.json")))fs.renameSync(path.join(ver,"input.json"),path.join(ver,"inputs.json"));
 const sf=JSON.parse(fs.readFileSync(path.join(ver,"structural_fingerprint.json")));
 let inreq=[];try{inreq=JSON.parse(fs.readFileSync(path.join(ver,"inputs.json"))).inputs.filter(i=>!i.optional).map(i=>i.name)}catch(_){}
 fs.writeFileSync(path.join(ver,"manifest.json"),JSON.stringify({slug:name,name,description:name,version:"0.0.1",required_runtime:">=1.0.0",company:WS,target_url:(ex.find(s=>s.type==="navigate")||{}).url||"",inputs_required:inreq,structural_fingerprint:sf,checksum:{}}));
 fs.symlinkSync(ver,path.join(ws,"_default",name,"current"),"junction");
 const ms=path.join(os.homedir(),"AppData","Local","ms-playwright");
 const child=spawn(process.execPath,[path.join(RT,"app","server.js")],{cwd:RT,stdio:["pipe","pipe","pipe"],env:{...process.env,CONXA_DIR:conxaDir,CONXA_DATA_DIR:dataDir,CONXA_SKIP_SELF_UPDATE:"1",PLAYWRIGHT_BROWSERS_PATH:ms,...(opt.env||{})}});
 let stderr="",buf="",id=1;const pend=new Map();child.stderr.on("data",d=>stderr+=d);
 child.stdout.on("data",d=>{buf+=d;let n;while((n=buf.indexOf("\n"))>=0){const l=buf.slice(0,n);buf=buf.slice(n+1);let m;try{m=JSON.parse(l)}catch(_){continue}if(m.id&&pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id)}}});
 const send=(method,params)=>new Promise((res,rej)=>{const i=id++;pend.set(i,res);setTimeout(()=>{if(pend.has(i)){pend.delete(i);rej(new Error("timeout"))}},opt.timeout||150000);child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:i,method,params})+"\n")});
 const before=fs.existsSync(LOG)?fs.readFileSync(LOG,"utf8").length:0,t0=Date.now();let text="",err="",images=0;
 try{await send("initialize",{protocolVersion:"2024-11-05",capabilities:{},clientInfo:{name:"lf",version:"1"}});
  const r=await send("tools/call",{name:"execute_skill",arguments:{skill:name,workspace_id:WS,inputs,watch:false}});
  const c=(r.result&&r.result.content)||[];text=c.filter(x=>x.type==="text").map(x=>x.text).join("\n");images=c.filter(x=>x.type==="image").length;if(r.error)err=JSON.stringify(r.error);if(r.result&&r.result.isError)err="isError"}catch(e){err=e.message}
 const took=Date.now()-t0;await new Promise(r=>setTimeout(r,800));
 const lines=(fs.existsSync(LOG)?fs.readFileSync(LOG,"utf8").slice(before):"").trim().split("\n").filter(Boolean).map(l=>l.replace(/^\S+ /,""));
 const rec=path.join(conxaDir,"logs","recovery.log");const recs=fs.existsSync(rec)?fs.readFileSync(rec,"utf8"):"";
 const tag=`R-${name}-${variant}${opt.tag?"-"+opt.tag:""}`;
 fs.writeFileSync(path.join(EV,tag+".txt"),`inputs ${JSON.stringify(inputs)}\nms ${took} images ${images} err ${err}\n--- response\n${text}\n--- page log\n${lines.join("\n")}\n--- recovery.log\n${recs.slice(-6000)}\n--- stderr tail\n${stderr.slice(-4000)}\n`);
 try{child.stdin.end()}catch(_){}await new Promise(r=>setTimeout(r,1500));try{child.kill()}catch(_){}
 if(opt.keep)console.log("kept",tmp);else try{fs.rmSync(tmp,{recursive:true,force:true})}catch(_){}
 console.log(`== ${tag} ${took}ms ${err} img=${images}\n   page: ${lines.join(" ; ")}\n   resp: ${text.replace(/\s+/g," ").slice(0,520)}`);
 return{text,lines,err};
}
module.exports=runCase;
if(require.main===module)(async()=>{const[name,vs,inp]=process.argv.slice(2);for(const v of vs.split(","))await runCase(name,v,inp?JSON.parse(inp):{});process.exit(0)})();
