# LFB-040 retest: process presence over time after a finished run, a parked run (question) and a plain finished run.
import sys,subprocess,time,os,json,shutil,re
R=r"C:/Users/kiran/Desktop/Conxa"
sys.path[:0]=[R+"/conxa-builder/python",R+"/packages/conxa-core"]
os.environ["CONXA_STUDIO_HOME"]=os.path.expanduser("~/.conxa-build-studio-dev")
os.environ["SKILL_ALLOW_NO_PROVIDERS"]="1"
from pathlib import Path
from conxa_compile import computer_runtime as cr
conxa,data=cr.prepare()
print("conxa_dir",conxa,"data",data)
src=Path(sys.argv[1])   # a session conxaDir from run3.session (skill-packs/lf)
dst=conxa/"skill-packs"/"lf"
shutil.rmtree(dst,ignore_errors=True); shutil.copytree(src/"skill-packs"/"lf",dst)
def procs():
    out=subprocess.run(["powershell","-NoProfile","-Command","Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'conxa-runtime' } | ForEach-Object { '{0} {1} prio={2}' -f $_.ProcessId,$_.Name,$_.Priority }"],capture_output=True,text=True).stdout
    return out.strip().splitlines()
mode=sys.argv[2]; skill=sys.argv[3]; inputs=json.loads(sys.argv[4]) if len(sys.argv)>4 else {}
ask = mode in ("parked",)
print("before",procs())
call=cr.call_tool(conxa,data)
t0=time.time()
r=cr.run_workflow(call,"lf",skill,inputs,attended=True,ask=ask)
print("run",str(r)[:300], int(time.time()-t0),"s")
t0=time.time()
for s in [int(x) for x in sys.argv[5].split(",")]:
    time.sleep(max(0,s-(time.time()-t0)))
    print(int(time.time()-t0),"s",procs(),flush=True)
