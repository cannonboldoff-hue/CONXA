const c=require("C:/Users/kiran/Desktop/Conxa/runtime/app/choice.js");const pm=require("C:/Users/kiran/Desktop/Conxa/runtime/app/pick_memory.js");
const O=(...l)=>l.map((x,i)=>({label:x,value:"v"+i}));
for(const [v,l] of [["गोवा",["दिल्ली"]],["गोवा",["दिल्ली","Other"]],["A+",["A-","B+"]],["-500",["500","1000"]],["500",["-500","5000"]],["500",["500.75","5000"]],["500",["1,500","5,000"]],["José",["Jos","Zed"]],["Applicable",["Not Applicable","Other"]]]){
 for(const strict of [false,true]){const r=c.matchOption(v,O(...l),{strict});console.log(v,JSON.stringify(l),"strict="+strict,"=>",r&&r.label,"| note:",r?c.nearPickNote(v,r):"-")}}
console.log("keys", pm.keyOf("s3","महाराष्ट्र")===pm.keyOf("s3","गोवा"), pm.keyOf("s3","A+")===pm.keyOf("s3","A-"), pm.keyOf("s3","-500")===pm.keyOf("s3","500"));
