import sys, json, shutil, time, os
from pathlib import Path
sys.path[:0]=[r"C:/Users/kiran/Desktop/Conxa/conxa-builder/python", r"C:/Users/kiran/Desktop/Conxa/packages/conxa-core"]
from conxa_compile import run_list as rl, scheduled_list as sl, computer_runtime as cr
base=Path("sch").resolve(); shutil.rmtree(base,ignore_errors=True); base.mkdir()
home=base/"home"; cr.home=lambda: home
cr.installed_workflows=lambda d:[{"workspace_id":"ws","skill":"s","inputs":[{"name":"client"},{"name":"amt"}]}]
ran=[]
cr.run_workflow=lambda call,w,s,v,attended=True: (ran.append(dict(v)), {"ok":True,"message":"ok"})[1]
def job(folder):
    j=base/"job.json"; j.write_text(json.dumps({"list":{"folder":str(folder),"headers":["Client","Amount"],"match":{"client":"Client","amt":"Amount"}},"workspace_id":"ws","slug":"s","id":"1","status_file":str(base/"st.json")})); return j
def go(label,folder):
    code=sl.run(job(folder), call=lambda *a:None); print(label,"exit",code,json.loads((base/"st.json").read_text()).get("message"),"| ran:",ran); ran.clear()
f=base/"in"; f.mkdir()
go("K10 empty",f)
(f/"a.csv").write_text("Client,Amount\nA,1\nB,2\n")
go("K10 first",f)
(f/"a.csv").write_text("Client,Amount\nA,1\nB,2\n")
go("K10 same file dropped again",f)
shutil.rmtree(f); f.mkdir()
fh=open(f/"h.csv","w"); fh.write("Client,Amount\nAcme,1500\nBeta,25"); fh.flush()
try: go("K10 half-written",f)
except Exception as e: print("K10 half-written: run crashed",type(e).__name__,"| rows ran:",ran,"| status file now:",json.loads((base/"st.json").read_text())["message"]); ran.clear()
fh.write("00\nGamma,10\n"); fh.close()
print(" left:",[str(p.relative_to(f)) for p in f.rglob("*") if p.is_file()])
go("K10 next time after writer finished",f)
shutil.rmtree(f); f.mkdir()
(f/"old.csv").write_text("Client,Amount\nOLD,1\n"); os.utime(f/"old.csv",(time.time()-100,)*2); (f/"new.csv").write_text("Client,Amount\nNEW,2\n")
go("K10 two files",f); print(" left:",[p.name for p in f.iterdir()]); go("K10 two files, next time",f)
shutil.rmtree(f); f.mkdir()
(f/"c.csv").write_text("Client,Amt\nA,1\n"); go("K10 columns changed",f)
# K3 crash mid-row then scheduled run again
shutil.rmtree(f); f.mkdir()
(f/"k.csv").write_text("Client,Amount\nA,1\nB,2\nC,3\n")
n=[0]
def crash(call,w,s,v,attended=True):
    ran.append(dict(v)); n[0]+=1
    if n[0]==2: raise KeyboardInterrupt
    return {"ok":True}
cr.run_workflow=crash
try: go("K3 killed",f)
except KeyboardInterrupt: print("K3 process killed during row 2, ran:",ran); ran.clear()
go("K3 next scheduled time",f)
print([p.name for p in f.rglob("*.csv")])
print(next((f/"done").glob("*results.csv")).read_text(encoding="utf-8-sig"))
