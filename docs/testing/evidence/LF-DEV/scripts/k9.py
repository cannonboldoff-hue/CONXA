import sys, shutil
from pathlib import Path
sys.path[:0]=[r"C:/Users/kiran/Desktop/Conxa/conxa-builder/python", r"C:/Users/kiran/Desktop/Conxa/packages/conxa-core"]
from conxa_compile import run_list as rl
d=Path("k9").resolve(); shutil.rmtree(d,ignore_errors=True); (d/"j").mkdir(parents=True)
f=d/"list.csv"; f.write_text("Client\nA\nB\n")
res=d/"list - results.csv"; res.write_text("old")
h=open(res,"r")   # held open the way a spreadsheet holds it: no replace allowed
b=rl.open_batch(d/"j",f,"ws","skill",{"client_name":"Client"})
for _ in range(2): out=b.step(lambda v:{"ok":True,"message":"=HYPERLINK(1)"})
h.close()
print(out); print(sorted(p.name for p in d.iterdir()))
print(Path(out["results_path"]).read_text(encoding="utf-8-sig"))
