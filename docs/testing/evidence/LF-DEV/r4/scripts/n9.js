const {session,run}=require("./run3.js");const {execSync}=require("child_process");
(async()=>{
 const se=session("lf-report",{q:{v:"late12"}});
 const p=run(se,{inputs:{client_name:"Acme"},ask:true,tag:"N4-late12",env:{CONXA_LOW_PRIORITY:"1"}});
 await new Promise(r=>setTimeout(r,7000));
 const out=execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'conxa-lf3|ms-playwright|runtime.app.server.js' -and $_.Name -match 'node|chrome|headless' } | ForEach-Object { '{0} {1} prio={2}' -f $_.ProcessId,$_.Name,$_.Priority }"`).toString();
 console.log(out);
 await p; process.exit(0)})();
