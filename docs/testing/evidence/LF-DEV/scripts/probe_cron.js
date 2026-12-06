const c=require("C:/Users/kiran/Desktop/Conxa/runtime/app/cron_lite.js");
for(const e of ["99 99 99 99 99","- - - - -","0 9 31 2 *","0 9 31 * *","* * * * *","0 9 30 2 *","5-1 * * * *","*/0 * * * *","abc"]){try{const n=c.nextAfter(e,new Date(2026,3,1));console.log(JSON.stringify(e),"next",n&&n.toString().slice(0,21))}catch(x){console.log(JSON.stringify(e),"refused:",x.message)}}
