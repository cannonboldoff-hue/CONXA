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

import threading
f=base/"in2"; f.mkdir()
p=f/"live.csv"; p.write_text("Client,Amount\nAcme,1500\nBeta,25")
def writer():
    time.sleep(25)
    with p.open("a") as fh: fh.write("00\nGamma,10\n")
threading.Thread(target=writer).start()
t0=time.time()
go("K10 file still being saved at due time",f)
print(" took",round(time.time()-t0),"s; left:",[str(q.relative_to(f)) for q in f.rglob("*") if q.is_file()])
