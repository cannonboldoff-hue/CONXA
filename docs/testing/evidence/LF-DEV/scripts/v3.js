const http=require("http"),run=require("./run.js");const got=[];
const s=http.createServer((q,r)=>{let b="";q.on("data",d=>b+=d);q.on("end",()=>{got.push(q.url+" "+b);r.writeHead(200);r.end("{}")})}).listen(8097,"127.0.0.1",async()=>{
 const tracking={enabled:true,tracking_url:"http://127.0.0.1:8097/t",tracking_token:"qa",workspace_id:"lf",schema_version:1,protocol_version:1};
 await run("lf-report","clean",{client_name:"ZebraPrivateValue77"},{tracking,tag:"v3ok",env:{CONXA_TRACKING_DISABLED:""}});
 await run("lf-report","gone",{client_name:"ZebraPrivateValue77"},{tracking,tag:"v3fail"});
 const all=got.join("\n");console.log("batches",got.length,"bytes",all.length);
 for(const w of ["ZebraPrivateValue77","127.0.0.1:8098","lf/app.html","Show report","client name","Bharat","Close my account"]) console.log(w, all.toLowerCase().includes(w.toLowerCase()));
 require("fs").writeFileSync("C:/Users/kiran/Desktop/Conxa/docs/testing/evidence/LF-DEV/V3-usage-reports.txt",all);console.log(all.slice(0,900));s.close();process.exit(0)});
