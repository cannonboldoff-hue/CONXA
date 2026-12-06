import sys,subprocess,time,os,json
R=r"C:/Users/kiran/Desktop/Conxa"
sys.path[:0]=[R+"/conxa-builder/python",R+"/packages/conxa-core"]
os.environ["CONXA_STUDIO_HOME"]=os.path.expanduser("~/.conxa-build-studio-dev")
os.environ["SKILL_ALLOW_NO_PROVIDERS"]="1"
from pathlib import Path
from conxa_compile import computer_runtime as cr
conxa=Path(sys.argv[1]); data=Path(sys.argv[2])
def procs():
    out=subprocess.run(["powershell","-NoProfile","-Command","Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'conxa-runtime|node|chrome-headless' -and $_.CommandLine -match 'conxa-runtime|app.server|ms-playwright' } | ForEach-Object { '{0} {1} prio={2}' -f $_.ProcessId,$_.Name,$_.Priority }"],capture_output=True,text=True).stdout
    return out.strip().splitlines()
print("before",procs())
call=cr.call_tool(conxa,data)
r=cr.run_workflow(call,"wrk_local","qa-lf-r2-report-8cb316ff",{"client_name":"Acme"},attended=True,ask=False)
print("run",r)
t0=time.time()
print("after run",procs())
for s in (60,100,125,150,200):
    time.sleep(max(0,s-(time.time()-t0)))
    print(int(time.time()-t0),"s",procs())
