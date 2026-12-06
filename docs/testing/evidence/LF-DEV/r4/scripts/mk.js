const {session}=require("./run3.js");
const [name,qs]=process.argv.slice(2);const q=qs?JSON.parse(qs):{};
const se=session(name,{q});console.log(se.conxaDir);process.exit(0)
