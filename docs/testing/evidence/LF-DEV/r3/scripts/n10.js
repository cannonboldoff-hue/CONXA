const {session,run}=require("./run3.js");const {execSync}=require("child_process");
const ps=c=>execSync(`powershell -NoProfile -Command "${c}"`).toString();
(async()=>{
 const orig=ps("$c=Get-Clipboard -Raw; if($c -eq $null){'<<NULL>>'}else{$c}").replace(/\r?\n$/,"");
 console.log("clipboard was text of length",orig.length);
 if(orig==="<<NULL>>"||orig.length<5000){
  ps("Set-Clipboard -Value 'QA-LF-SENTINEL-1234'");
  const se=session("lf-report",{mutate:ex=>{const i=ex.findIndex(s=>s.type==="type");ex.splice(i,0,{type:"clipboard_write",value:"QA-LF-WRITTEN-BY-RUN"});return ex}});
  await run(se,{inputs:{client_name:"Acme"},ask:true,watch:true,tag:"N2-clip-headed"});
  const after=ps("Get-Clipboard -Raw").trim();
  console.log("clipboard after run:",after);
  // restore the person's original text
  if(orig==="<<NULL>>") ps("Set-Clipboard -Value $null"); else ps("Set-Clipboard -Value '"+orig.replace(/'/g,"''")+"'");
 } else console.log("clipboard too large, skipped");
 process.exit(0)})();
