const c=require("C:/Users/kiran/Desktop/Conxa/runtime/app/choice.js");
for (const [a,o] of [["<10",[">10","10+"]],["<10",[">10","20"]],["C#",["C","C++"]],["C#",["C","Go"]],["≥5",["≤5","9"]],["$100",["₹100","200"]],["€100",["£100","200"]]]) for (const strict of [false,true]){
 const m=c.matchOption(a,o.map(x=>({label:x,value:x})),{strict}); console.log(JSON.stringify(a),JSON.stringify(o),"strict",strict,"=>",m&&m.option?m.option.label||m.label:JSON.stringify(m&&m.label||m), "note:", m&&m.note);}
