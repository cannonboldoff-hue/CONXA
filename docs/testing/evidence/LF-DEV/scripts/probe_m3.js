const fs=require("fs"),os=require("os"),path=require("path"),{spawnSync,spawn}=require("child_process");
const rs=require("C:/Users/kiran/Desktop/Conxa/runtime/app/run_slot.js");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"slot-"));
const holder=`const rs=require("C:/Users/kiran/Desktop/Conxa/runtime/app/run_slot.js");rs.acquire(process.argv[1],{run_id:"x",skill:"a"}).then(()=>{console.log("held");setInterval(()=>{},1000)})`;
const c=spawn(process.execPath,["-e",holder,dir],{stdio:["ignore","pipe","inherit"]});
c.stdout.once("data",async()=>{
 console.log("M1 allBusy while held:",rs.allBusy(dir));
 let waited=false;const t=Date.now();
 setTimeout(()=>{c.kill("SIGKILL");console.log("holder killed")},1500);
 const got=await rs.acquire(dir,{run_id:"y",skill:"b"},{onWait:()=>waited=true});
 console.log("M3 got slot after",Date.now()-t,"ms; waited announced",waited);got.release();
 console.log("M3 files",fs.readdirSync(path.join(dir,"locks")));process.exit(0);
});
