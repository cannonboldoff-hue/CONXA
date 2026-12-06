import sys,subprocess,time,os
R=r"C:/Users/kiran/Desktop/Conxa"
sys.path[:0]=[R+"/conxa-builder/python",R+"/packages/conxa-core"]
os.environ["CONXA_STUDIO_HOME"]=os.path.expanduser("~/.conxa-build-studio-dev"); os.environ["SKILL_ALLOW_NO_PROVIDERS"]="1"
from conxa_compile import computer_runtime as cr
conxa,data=cr.prepare()
def procs():
    return subprocess.run(["powershell","-NoProfile","-Command","Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'conxa-runtime' } | ForEach-Object { '{0} {1}' -f $_.ProcessId,$_.Name }"],capture_output=True,text=True).stdout.strip().splitlines()
print("before",procs(),flush=True)
r=cr.run_workflow(cr.call_tool(conxa,data),"lf","lf-el",{},attended=True,ask=True,answer=(1,"__stop__"))
print("answered",str(r)[:200],flush=True)
t0=time.time()
for s in (60,100,115,130,150):
    time.sleep(max(0,s-(time.time()-t0))); print(int(time.time()-t0),"s",procs(),flush=True)
