const R="C:/Users/kiran/Desktop/Conxa/runtime/app/";
const c=require(R+"choice.js"), s=require(R+"site_rules.js"), d=require(R+"date_picker.js"), dp=require(R+"dismiss_patterns.js"), pm=require(R+"pick_memory.js");
const O=(...l)=>l.map(x=>({label:x,value:x}));
const m=(v,l,h)=>{let tie=null;const r=c.matchOption(v,O(...l),{...h,onTie:t=>tie=t.map(o=>o.label)});return r?r.label:(tie?"TIE "+JSON.stringify(tie):"null")};
function p(id,v,l,h){console.log(id,JSON.stringify(v).slice(0,40),JSON.stringify(l).slice(0,90),h?JSON.stringify(h):"","=>",m(v,l,h),"| tiedLabels:",JSON.stringify(c.tiedLabels(v,O(...l),h)))}
p("B1","QR",["QR Recent","Cash"]); console.log(" note:",c.nearPickNote("QR",{label:"QR Recent",value:"QR Recent"}));
p("B2","QR",["QR Recent","QR Old"]);
p("B3","1234",["12345"]);p("B3","123",["1234","12345"]);p("B3","INV-7",["INV-70"]);p("B3","INV 7",["INV-7 old","INV-70"]);
p("B4","QA",["QR Recent"]);
p("B5","Bank transfer",["Bank transfer (NEFT)","Bank transfer (RTGS)"]);p("B5b","Bank transfer",["(NEFT)","(RTGS)"]);
p("B6","QR",["QR Recent","Cash"],{strict:true});p("B6","male",["Male","Female"],{strict:true});p("B6","Maharastra",["Maharashtra","Goa"],{strict:true});
p("B7","  male ",["Male","Female"]);p("B7","MALE",["Male","Female"]);p("B7","male.",["Male","Female"]);
p("B8","M",["Male","Married"]);
p("B9","500",["500.00","5000"]);p("B9","500",["5000"]);p("B9","500",["500.00"]);p("B9","1 May",["11 May"]);p("B9","1 May",["11 May","1 May 2026"]);p("B9","500",["-500","5000"]);p("B9","500",["1,500","5,000"]);p("B9","500",["500.75","5000"]);p("B9","5",["5.5 percent","15"]);p("B9","-500",["500"]);p("B9","5.00",["5 00 pm"]);p("B9","1,500",["1.500"]);
p("B10","महाराष्ट्र",["महाराष्ट्र","गोवा"]);p("B10","गोवा",["महाराष्ट्र","गुजरात"]);p("B10","महा",["महाराष्ट्र","गोवा"]);p("B10","गोवा",["दिल्ली"]);p("B10","गोवा 1",["दिल्ली 1","पुणे 2"]);
p("B10","😀",["😀","😢"]);p("B10","😀",["Yes","No"]);p("B10","Jos\u00e9",["Jos\u00e9","Josh"]);p("B10","Jose",["Jos\u00e9","Josh"]);p("B10","Jos\u00e9",["Jos"]);p("B10","Jos\u00e9",["Jos\u00e8","Zed"]);p("B10","Andr\u00e9",["Andr\u00e8","Bo"]);
p("B10","<script>",["<script>","script"]);p("B10","<script>",["Script writer"]);p("B10","x".repeat(5000),["x","y"]);p("B10","(.*)",["Cash","(.*)"]);p("B10","(.*)",["Cash","Bank"]);p("B10","C++",["C","C#"]);p("B10","C#",["C","C++"]);p("B10","A+",["A-","B+"]);p("B10","O+",["O-","AB+"]);p("B10","+5",["-5","50"]);p("B10","<10",[">10","10+"]);
p("B11","Delhi",["Delhi","Delhi"]);console.log("B11 dup labels diff values",c.matchOption("Delhi",[{label:"Delhi",value:"1"},{label:"Delhi",value:"2"}]),c.tiedLabels("Delhi",[{label:"Delhi",value:"1"},{label:"Delhi",value:"2"}]),c.matchOption("a",[]),c.matchOption("",O("a")),c.matchOption(null,null));
console.log("B12",c.matchOptions("Cricket, Zzz",O("Cricket","Music")),c.matchOptions("Cricket, Music",O("Cricket","Music")),c.matchOptions("",O("Cricket")),c.matchOptions([],O("Cricket")),c.matchOptions("Sales, Marketing",O("Sales, Marketing","Sales","Marketing")));
p("B13","Maharastra",["Maharashtra","Goa"]);p("B13","Account 12345678",["Account 12345679"]);
p("B13","Paid",["Unpaid","Pending"]);p("B13","Active",["Inactive","Closed"]);p("B13","Registered",["Unregistered","Other"]);p("B13","Reconciled",["Unreconciled","Other"]);p("B13","Applicable",["Not Applicable","Other"]);p("B13","Approved",["Not Approved","Pending"]);p("B13","Eligible",["Not Eligible","Pending"]);p("B13","Resident",["Non Resident","Foreign"]);p("B13","Taxable",["Non Taxable","Exempt"]);p("B13","Resident",["Non-Resident","Not Ordinarily Resident"]);p("B13","Audited",["Unaudited"]);p("B13","authorised",["unauthorised"]);p("B13","Authorized",["Authorised","x"]);p("B13","Iceland",["Ireland"]);p("B13","Not Applicable",["Applicable"]);p("B13","Unregistered",["Registered"]);p("B13","Male",["Female"]);p("B13","Payable",["Not Payable"]);p("B13","Male",["Male child","Female"]);p("B13","Import",["Import Reversal","Export"]);p("B13","Delete",["Delete all","Cancel"]);
const ps=(v,l)=>p("B13s",v,l,{strict:true});ps("Applicable",["Not Applicable"]);
// B14
const fs=require("fs"),os=require("os"),path=require("path");const dir=fs.mkdtempSync(path.join(os.tmpdir(),"pm-"));
pm.remember(dir,"ws","wf","step3","QR","QR Old");const kept=pm.load(dir,"ws","wf");console.log("B14",pm.recall(kept,"step3","QR"),pm.recall(kept,"step3"," qr "),pm.recall(kept,"step4","QR"),pm.recall(pm.load(dir,"ws","other"),"step3","QR"));
pm.remember(dir,"ws","wf","step3","😀","x");console.log("B14 nonlatin key collision:",pm.recall(pm.load(dir,"ws","wf"),"step3","महाराष्ट्र"), pm.keyOf("s","महाराष्ट्र"), pm.keyOf("s","गोवा"));
// C
const dmy="DD/MM/YYYY",mdy="MM/DD/YYYY";
for(const [v,f] of [["03/04/2026",dmy],["03/04/2026",mdy],["03/04/2026",undefined],["31/02/2026",dmy],["29/02/2027",dmy],["29/02/2028",dmy],["03/04/26",dmy],["03/04/26","DD/MM/YY"],["",dmy],["abc",dmy],["2026-12-31",undefined],["2026-02-31",dmy],["31 December 2026",undefined],["Dec 31, 2026",undefined],["31.12.2026",dmy],["31-12-2026",dmy],["31.12.2026","DD.MM.YYYY"],["13/13/2026",dmy],["1 Ma 2026",undefined],["31 Decx 2026",undefined],["31 Janet 2026",undefined],["12/31/2026",dmy]]) console.log("C-dp",JSON.stringify(v),f,"=>",JSON.stringify(d.parseDateInput(v,f)));
for(const v of ["03/04/2026","31/12/2026","12/31/2026","31/02/2026","31-12-2026","2026-02-31","2026-13-01","31/12/26","31/12.2026"]) console.log("C-sr parseDate",v,JSON.stringify(s.parseDate(v)),"fmt DMY:",s.formatDate(v,s.dateShape("25/03/2026")));
console.log("C-sr valueOrder",s.formatDate("03/04/2026",s.dateShape("25/03/2026"),"DMY"),s.formatDate("03/04/2026",s.dateShape("03/25/2026"),"DMY"),s.dateShape("03/04/2026"),s.dateShape("2026-3-5"),s.formatDate("31/02/2026",s.dateShape("25/03/2026"),"DMY"));
for(const ex of ["485000","4,85,000","1,49,999.50","485,000.00","1.234,56","485000.00","1,000"]){const sh=s.numberShape(ex);console.log("C4 shape",ex,JSON.stringify(sh));for(const v of ["485000","1499.5","Rs 4,85,000","1,49,999.50","(500)","-12","1.234,56","1.5","12.345","100000000",""]) process.stdout.write(`  ${v}=>${s.formatNumber(v,sh)};`);console.log()}
console.log("C5",JSON.stringify(d.parseHeader("September 2026")),JSON.stringify(d.parseHeader("सितंबर 2026")),d.monthDelta("December 2026",2027,1),d.monthDelta("septembre 2026",2026,10),d.headerMatches("octobre 2026",2026,12),JSON.stringify(d.parseHeader("Marzo 2026")),JSON.stringify(d.parseHeader("Marché 2026")),JSON.stringify(d.parseHeader("Mai 2026")),JSON.stringify(d.parseHeader("Dezember 2026")));
console.log("C6",d.dateFromOffset(1,new Date(2026,0,31)),d.dateFromOffset(-1,new Date(2026,2,1)),d.dateFromOffset(1,new Date(2026,11,31)),d.dateFromOffset(1,new Date(2028,1,28)));
// D
(async()=>{
const run=async(id,pages,max)=>{let i=0;const r=await s.findRowAcrossPages({readRows:async()=>pages[Math.min(i,pages.length-1)],isMatch:x=>x==="T",goNext:async()=>{if(pages.loop){return true}i++;return i<pages.length},maxPages:max});console.log(id,JSON.stringify(r))};
await run("D1",[["a"],["b"],["T"]]);await run("D2 same page",[["T","T"]]);await run("D2 cross page",[["T"],["b"],["T"]]);
const lp=[["a"]];lp.loop=true;await run("D3 loop",lp,10);await run("D4 empty",[[]]);
// E
const mk=(n,f)=>Array.from({length:n},(_, i)=>({t:i*100,pending:0,busy:false,sig:"a",...f(i)}));
console.log("E1 quiet",s.pageReady(mk(10,()=>({}))),"busy",s.pageReady(mk(10,()=>({busy:true}))),"pending",s.pageReady(mk(10,()=>({pending:1}))),"changing",s.pageReady(mk(10,i=>({sig:String(i)}))));
console.log("E2 ticker 20s",s.pageReady(mk(200,i=>({sig:String(i)}))),"longpoll",s.pageReady(mk(200,()=>({pending:1}))),"sparse",s.pageReady([{t:0,pending:0,busy:false,sig:"a"},{t:5000,pending:0,busy:false,sig:"a"}]),s.pageReady([]),s.pageReady(mk(1,()=>({}))));
// F
for(const [t,b] of [["We use cookies",["Accept all","Reject all"]],["We use cookies",["Accept all"]],["We use cookies",["Accept","Close"]],["We use cookies",["Accept","Got it"]],["We use cookies",["Manage","×"]],["Delete this file? It cannot be undone. privacy",["Delete","Cancel"]],["Privacy notice: save changes?",["Save","Dismiss"]],["Terms: we use cookies",["OK","Continue"]],["You have unsaved changes. Notice",["Discard changes","Close"]],["notice: Your session will expire",["Close"]],["This is an important notice: file your return",["Not now","Proceed"]]]) console.log("F1sr",t,b,"=>",s.noticeButton(t,b));
console.log("F1dp known accept selectors:",dp.KNOWN_DISMISS_SELECTORS.filter(x=>/accept|allow|optin|consent-button/i.test(x)).length,"of",dp.KNOWN_DISMISS_SELECTORS.length);
for(const l of ["Close","Confirm and close","Close account","Close without saving","Cancel subscription","Cancel order","Cancel","Skip payment","Close ticket","Discard and close","×","Later","Accept all","OK","Dismiss alert and delete","Close registration","बंद करें","Schließen","Cancel return filing","Close books","Skip verification","Not now","Logout and close","Send later","Publish later","Close the deal","Cancel e-invoice"]) console.log("F6 isSafeDismiss",JSON.stringify(l),dp.isSafeDismissLabel(l),"dialog:",dp.isSafeDismissLabel(l,{inDialogChrome:true}));
// I
console.log("I1",s.fileArrived({exists:true,size:0}),s.fileArrived({exists:false,size:5}),s.fileArrived(null),s.fileArrived({exists:true,size:120}));
})();
