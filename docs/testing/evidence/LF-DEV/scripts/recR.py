import sys, json, glob
exec(open('rec.py').read().split('if __name__')[0])
base="http://127.0.0.1:8098/lf/rec.html"
import time
acts=[("fill","#u","kirx",0.5),("js","0","",0.1),("press","Backspace","",0.5),("press","a","",0.8),("fill","#p","S3cretPw-QA-LF-9911",0.8),
      ("click","#menu","",1),("click","#back","",1),("click","#go","",2),("dbl","#dbl","",1.5),("mid","#menu","",1),("wheel","","",1)]
s=open('rec.py').read()
_orig=record
from playwright.sync_api import sync_playwright
import threading, asyncio, socket, tempfile
PORT[0]=free(); data=Path(tempfile.mkdtemp())
sess=RecordingSession(session_id="lf-rec",start_url=base,data_root=data/"sessions"); asyncio.run(sess.start()); time.sleep(1.2)
def person():
    with sync_playwright() as p:
        b=p.chromium.connect_over_cdp(f"http://127.0.0.1:{PORT[0]}"); pg=b.contexts[0].pages[0] if b.contexts[0].pages else b.contexts[-1].pages[0]
        pg=next(x for c in b.contexts for x in c.pages if "rec.html" in x.url)
        pg.click("#u"); pg.keyboard.type("kirx",delay=40); pg.keyboard.press("Backspace"); pg.keyboard.type("a",delay=40); time.sleep(.6)
        pg.click("#p"); pg.keyboard.type("S3cretPw-QA-LF-9911",delay=30); time.sleep(.8)
        for sel in ("#menu","#back","#go"): pg.click(sel); time.sleep(1.2)
        pg.dblclick("#dbl"); time.sleep(1.2); pg.click("#menu",button="middle"); time.sleep(1)
        pg.mouse.wheel(0,2600); time.sleep(.8); pg.mouse.wheel(0,-2600); time.sleep(.8)
t=threading.Thread(target=person); t.start(); t.join(60); time.sleep(2)
ev=sess.snapshot_events(); asyncio.run(sess.stop())
for e in ev: print("EV",e["action"]["action"],(e.get("target") or {}).get("id"),e.get("origin") or (e.get("extras") or {}).get("origin"),str(e["action"].get("value"))[:30])
d=compile_pack("lf-rec",ev,data,Path("packs")/"lf-rec")
hits=[]
for root in (data, Path("packs")/"lf-rec"):
    for f in Path(root).rglob("*"):
        if f.is_file() and b"S3cretPw-QA-LF-9911" in f.read_bytes(): hits.append(str(f))
print("R3 password hits:",hits)
ex=json.loads((d/"execution.json").read_text(encoding="utf-8"))
for s in ex: print("STEP",s["type"],((s.get("identity_bundle") or {}).get("fingerprint") or {}).get("element_id"),str(s.get("value"))[:30])
