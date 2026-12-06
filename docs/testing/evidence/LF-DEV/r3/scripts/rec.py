"""Record actions on a fixture page headless (real CDP input), compile with no model, write a runtime pack."""
import asyncio, json, shutil, socket, sys, tempfile, time
from pathlib import Path
from unittest.mock import patch
R = r"C:/Users/kiran/Desktop/Conxa"
sys.path[:0] = [R + "/conxa-builder/python", R + "/packages/conxa-core"]
from playwright.sync_api import BrowserType, sync_playwright
from conxa_compile.recorder.session import RecordingSession
from conxa_core.config import settings

_REAL = BrowserType.launch
def free():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); return s.getsockname()[1]
PORT = [0]
def _headless(self, *a, **k):
    k["headless"] = True; k["args"] = [*(k.get("args") or []), f"--remote-debugging-port={PORT[0]}"]
    return _REAL(self, *a, **k)
BrowserType.launch = _headless

class _NoModel:
    pool = (object(),)
    def route_text(self, *a, **k): return None
    def route_vision(self, *a, **k): return None
    def stats(self): return {}

def record(name, url, actions, out):
    PORT[0] = free(); data = Path(tempfile.mkdtemp())
    sess = RecordingSession(session_id=name, start_url=url, data_root=data / "sessions")
    asyncio.run(sess.start()); time.sleep(1.2)
    import threading
    err = []
    def person():
        try:
            with sync_playwright() as p:
                b = p.chromium.connect_over_cdp(f"http://127.0.0.1:{PORT[0]}")
                page = next(pg for c in b.contexts for pg in c.pages if url.split('?')[0] in pg.url)
                for a in actions:
                    if a[0] == "fill": page.click(a[1]); page.keyboard.type(a[2], delay=30)
                    elif a[0] == "click": page.click(a[1])
                    elif a[0] == "upload": page.set_input_files(a[1], a[2])
                    elif a[0] == "goto": page.goto(a[1])
                    elif a[0] == "focuskeys": page.focus(a[1]); page.keyboard.type(a[2], delay=60)
                    elif a[0] == "select": page.select_option(a[1], label=a[2])
                    elif a[0] == "js": page.evaluate(a[1])
                    elif a[0] == "hover": page.hover(a[1])
                    elif a[0] == "wheel": page.mouse.move(400, 400); page.mouse.wheel(0, a[1])
                    elif a[0] == "popupclick": [pg for c in b.contexts for pg in c.pages if "tabs_child" in pg.url][-1].click(a[1])
                    elif a[0] == "frameclick": page.frame_locator("#fr").locator(a[1]).click()
                    time.sleep(a[3] if len(a) > 3 else 1.5)
        except Exception as e: err.append(repr(e))
    t = threading.Thread(target=person); t.start(); t.join(60)
    time.sleep(2.0)
    events = sess.snapshot_events()
    asyncio.run(sess.stop())
    if err: print("PERSON ERR", err)
    return events, data, sess

def compile_pack(name, events, data, out):
    from conxa_compile.compiler.build import compile_skill_package
    from conxa_compile.pipeline.run import run_pipeline, pipeline_drops
    from conxa_compile.skill_package_builder_saved_skill import _build_workflow_from_saved_skill
    sdir = data / "sessions" / name
    ev = sdir / "events.jsonl"
    if not ev.exists():
        found = list(data.rglob("events.jsonl")); ev = found[0]; sdir = ev.parent
    raw = [json.loads(l) for l in ev.read_text(encoding="utf-8").splitlines() if l.strip()]
    with patch.object(settings, "data_dir", data), patch("conxa_core.llm._router", _NoModel()):
        norm = run_pipeline(raw)
        pkg = compile_skill_package(norm, skill_id=f"skill_{name}", source_session_id=name, title=name, version=1, pipeline_drops=pipeline_drops(raw, norm))
        doc = pkg.model_dump(mode="json")
        shutil.rmtree(out, ignore_errors=True); out.mkdir(parents=True)
        _build_workflow_from_saved_skill(bundle_root=out, workflow_slug=name, saved_skill=doc, on_warning=lambda m: print("WARN", m))
    ex = next(out.rglob("execution.json"))
    d = json.loads(ex.read_text(encoding="utf-8"))
    for i, s in enumerate(d):
        print(" ", i, s.get("type"), "destr", s.get("destructive"), str(s.get("value") or s.get("url") or "")[:60], [a.get("type") + ("!" if a.get("required") else "") for a in ((s.get("validation") or {}).get("assertions") or s.get("assertions") or [])])
    return ex.parent

if __name__ == "__main__":
    base = "http://127.0.0.1:8098/lf/"
    specs = {
        "lf-report": (base + "app.html", [("fill", "#client", "Acme"), ("click", "#go", "", 3)]),
        "lf-row": (base + "list.html", [("click", "tr:nth-child(2) button", "", 3)]),
        "lf-tabs": (base + "tabs.html", [("click", "#open", "", 3), ("js", "0", "", 0.1), ("popupclick", "#here", "", 3)]),
        "lf-frames": (base + "frames.html", [("frameclick", "#in", "", 3), ("click", "#sh", "", 3)]),
        "lf-noread": (base + "list_noread.html", [("click", "tr:nth-child(2) button", "", 3)]),
        "lf-hover": ("http://127.0.0.1:8098/hover-fixture.html", [("hover", "#products", "", 1), ("click", "#pricing", "", 2)]),
        "lf-inf": ("http://127.0.0.1:8098/lf/inf_log.html", [("wheel", 6000, "", 1.5), ("wheel", 6000, "", 1.5), ("wheel", 6000, "", 1.5), ("click", "text=Pick item 27", "", 2)]),
        "lf-dl": (base + "dl.html", [("click", "#dl", "", 4)]),
        "lf-el": (base + "el.html?t=Save", [("click", "button:text-is('Save')", "", 2), ("click", "button:text-is('Pay now')", "", 2)]),
        "lf-pick": (base + "pick.html", [("focuskeys", "#rep", "QR Recent", 2), ("click", "#go", "", 2)]),
        "lf-pick1": (base + "pick.html", [("focuskeys", "#rep", "QR Recent", 2)]),
        "lf-num": (base + "el.html?t=Open+item+27&pay=", [("click", "button:text-is('Open item 27')", "", 2)]),
        "lf-sym2": (base + "el.html?t=%24100&pay=", [("click", "button:text-is('$100')", "", 2)]),
        "lf-sym3": (base + "el.html?t=C%23&pay=", [("click", "button:text-is('C#')", "", 2)]),
        "lf-vol": (base + "el.html?t=Inbox+(274)&pay=", [("click", "button:has-text('Inbox')", "", 2)]),
        "w1": ("https://the-internet.herokuapp.com/login", [("fill", "#username", "tomsmith", 2.5), ("fill", "#password", "SuperSecretPassword!", 2.5), ("click", "button.radius", "", 4), ("goto", "https://the-internet.herokuapp.com/download", "", 2), ("click", "a[href*='download/']", "", 4)]),
        "w5": ("https://the-internet.herokuapp.com/upload", [("upload", "#file-upload", r"C:/Users/kiran/AppData/Local/Temp/claude/s/811832342249/scratchpad/r3w/qa-lf-w5.txt", 2), ("click", "#file-submit", "", 3)]),
        "lf-sym": (base + "el.html?t=%3C10&pay=", [("click", "button:text-is('<10')", "", 2)]),
    }
    for name in sys.argv[1:] or specs:
        url, acts = specs[name]
        events, data, sess = record(name, url, acts, None)
        print(name, "events", [e["action"]["action"] for e in events])
        d = compile_pack(name, events, data, Path("packs") / name)
        print(" pack", d)
