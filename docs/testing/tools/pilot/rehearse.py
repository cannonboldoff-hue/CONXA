"""Rehearse the two ways a pilot fix is taken back, on a throwaway local cloud and a throwaway computer folder.

    python docs/testing/tools/pilot/rehearse.py

A. Workflow: release v1, then v2, roll back. The computer must hold v1 again.
B. Run engine: update, a damaged download, an engine that cannot start, then pulling it back.

The cloud, the "computer" and the engine files all live in a temporary folder. Every setting in the real .env is blanked
first, so no real database, email, payment or AI account can be reached. The running dev stack is not touched."""

from __future__ import annotations

import base64
import functools
import hashlib
import http.server
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
BACKEND = ROOT / "conxa-cloud" / "backend"
ADMIN = "rehearsal-only"
SERVER = """
import sys
from conxa_core.config import settings
assert not settings.database_url and not settings.auth_required and not settings.resend_api_key, "real settings leaked in"
import uvicorn
from app.main import app
uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
"""
results: list[tuple[bool, str]] = []


def check(ok: bool, text: str) -> None:
    results.append((bool(ok), text))
    print(("PASS  " if ok else "FAIL  ") + text, flush=True)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="conxa-rehearsal-"))
    port, file_port = free_port(), free_port()
    cloud = f"http://127.0.0.1:{port}"
    blank = {}
    for env_file in (*BACKEND.glob(".env*"), *ROOT.glob(".env*")):
        for name in re.findall(r"^(?:export )?([A-Za-z_][A-Za-z0-9_]*)\s*=", env_file.read_text(encoding="utf-8", errors="replace"), re.M):
            blank[name] = ""
    env = {**{k: v for k, v in os.environ.items() if not k.startswith(("SKILL_", "CONXA_", "LLM_", "CLERK_"))},
           **{k: v for k, v in blank.items() if k.startswith(("SKILL_DATABASE", "SKILL_RESEND", "SKILL_BUG", "SKILL_CLERK", "SKILL_API",
                                                              "CASHFREE", "CLERK", "LLM_", "CONXA_GITHUB", "CONXA_MANIFEST"))},
           "CONXA_ENV": "dev", "SKILL_AUTH_REQUIRED": "false", "SKILL_ALLOW_NO_PROVIDERS": "1", "SKILL_DATABASE_URL": "",
           "SKILL_RESEND_API_KEY": "", "SKILL_DATA_DIR": str(tmp / "cloud"), "CONXA_STUDIO_HOME": str(tmp / "cloud-home"),
           "CONXA_ADMIN_TOKEN": ADMIN,
           "PYTHONPATH": os.pathsep.join([str(BACKEND), str(ROOT / "packages" / "conxa-core")])}
    files = tmp / "files"
    files.mkdir()
    quiet = type("Quiet", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *_a: None})
    web = http.server.ThreadingHTTPServer(("127.0.0.1", file_port), functools.partial(quiet, directory=str(files)))
    threading.Thread(target=web.serve_forever, daemon=True).start()
    log = (tmp / "cloud.log").open("w", encoding="utf-8")
    server = subprocess.Popen([sys.executable, "-c", SERVER, str(port)], cwd=tmp, env=env, stdout=log, stderr=log)

    def api(path, method="GET", body=None, admin=False):
        req = urllib.request.Request(cloud + path, method=method, data=json.dumps(body or {}).encode() if method != "GET" else None,
                                     headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {ADMIN}"} if admin else {})})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            raise RuntimeError(f"{method} {path}: {exc.code} {exc.read()[:300]!r}") from exc

    try:
        for _ in range(120):
            if server.poll() is not None:
                raise RuntimeError("the local cloud did not start:\n" + (tmp / "cloud.log").read_text(encoding="utf-8")[-2000:])
            try:
                api("/api/v1/manifest.json")
                break
            except (OSError, RuntimeError):
                time.sleep(0.5)
        rehearse(tmp, files, f"http://127.0.0.1:{file_port}", cloud, api)
    finally:
        server.terminate()
        server.wait(10)
        web.shutdown()
        log.close()
        if all(ok for ok, _ in results) and results:
            shutil.rmtree(tmp, ignore_errors=True)
        else:
            print(f"Kept for a look: {tmp}")
    bad = sum(not ok for ok, _ in results)
    print(f"\n{len(results) - bad} of {len(results)} checks passed")
    return 1 if bad or not results else 0


def rehearse(tmp, files, file_url, cloud, api) -> None:
    for name in list(os.environ):
        if name.startswith(("SKILL_", "CONXA_")):
            del os.environ[name]
    os.environ.update(CONXA_ENV="dev", CONXA_STUDIO_HOME=str(tmp / "home"), CONXA_ACCOUNT_HOME=str(tmp / "home" / "account"),
                      SKILL_DATA_DIR=str(tmp / "home" / "data"), SKILL_DATABASE_URL="")
    sys.path[:0] = [str(ROOT / "conxa-builder" / "python"), str(ROOT / "packages" / "conxa-core")]
    from conxa_compile.running import computer_runtime as cr
    from services import bootstrap

    bootstrap.ensure_chromium = lambda *_a, **_k: None   # no browser is needed, and none is downloaded

    # ── the engine: today's source as three releases ─────────────────────
    names = [f["name"] for f in json.loads((ROOT / "runtime" / "app-layer-files.json").read_text(encoding="utf-8"))["files"]]
    meta = json.loads((ROOT / "runtime" / "app" / "version.json").read_text(encoding="utf-8-sig"))

    def engine_release(version, *, broken=False):
        path = files / f"conxa-app-{version}.zip"
        source = {n: (ROOT / "runtime" / "app" / n).read_bytes() for n in names}
        if broken:
            source["sync.js"] = source["server.js"] = b"throw new Error('broken release');\n"
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
            for n, data in source.items():
                z.writestr(n, data)
            z.writestr("version.json", json.dumps({**meta, "app_version": version, "min_host": "0.0.0",
                                                   "files": {n: hashlib.sha256(d).hexdigest() for n, d in source.items()}}))
        return {"version": version, "min_host": "0.0.0", "released_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "files": [{"filename": path.name, "url": f"{file_url}/{path.name}", "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}]}

    host = files / "conxa-runtime.exe"
    shutil.copy2(ROOT / "runtime" / "dist" / "conxa-runtime.exe", host)
    keytar = files / "keytar.node"
    found = next(iter((ROOT / "runtime" / "node_modules" / "keytar").rglob("keytar.node")), None)
    keytar.write_bytes(found.read_bytes() if found else b"")
    api("/api/v1/admin/component-versions/conxa_runtime", "POST", admin=True, body={"version": "host-v9.0.0", "files": [
        {"filename": f.name, "url": f"{file_url}/{f.name}", "sha256": hashlib.sha256(f.read_bytes()).hexdigest()} for f in (host, keytar)]})

    def ship(record):
        api("/api/v1/admin/component-versions/conxa_app", "POST", record, admin=True)

    def open_app(online=True):
        """What Conxa does when it is opened: a fresh process has no engine chosen, then it asks the cloud."""
        os.environ.pop("CONXA_APP_LOCAL_DIR", None)
        os.environ.pop("CONXA_RUNTIME_LOCAL_DIR", None)
        out = bootstrap.ensure_all(cloud if online else "http://127.0.0.1:9")
        return out, cr.prepare()

    def engine():
        return cr._read_json(cr.home() / ".conxa" / "version.json").get("app_version")

    def sync(conxa_dir, data_dir):
        cr.sign_in(api, conxa_dir, data_dir)
        done = cr._engine(conxa_dir, data_dir, "sync")
        return done.returncode == 0 and "skill sync complete" in done.stdout, (done.stdout + done.stderr)[-400:]

    def workflow_on_computer(conxa_dir):
        return next((w["version"] for w in cr.installed_workflows(conxa_dir) if w["skill"] == "rehearsal"), None)

    one, two, three = engine_release("app-v9.0.1"), engine_release("app-v9.0.2"), engine_release("app-v9.0.3", broken=True)
    ship(one)
    out, dirs = open_app()
    check(engine() == "app-v9.0.1", f"engine: a new computer gets the live engine ({engine()}, {out})")

    # ── A. workflow rollback ─────────────────────────────────────────────
    def publish(version, marker):
        def f(path, value):
            return {"path": path, "content_base64": base64.b64encode(json.dumps(value).encode()).decode()}
        base = "_default/rehearsal"
        api("/api/v1/workflows/publish", "POST", {
            "slug": "wrk_local", "skill_slug": "rehearsal", "group_id": "_default", "display_name": "Rehearsal",
            "skill_pack_version": version, "release_notes": marker,
            "files": [f(f"{base}/execution.json", [{"type": "navigate", "url": f"https://example.test/{marker}"}]),
                      f(f"{base}/manifest.json", {"name": "Rehearsal", "version": version}), f(f"{base}/inputs.json", {"inputs": []})]})
        api(f"/api/v1/workflows/v2/releases/{version}/release?skill_slug=rehearsal", "POST")

    for version, marker in (("1.0.0", "one"), ("1.1.0", "two")):
        publish(version, marker)
        ok, said = sync(*dirs)
        check(ok and workflow_on_computer(dirs[0]) == version, f"workflow: release {version} reaches the computer ({workflow_on_computer(dirs[0])}) {'' if ok else said}")
    api("/api/v1/workflows/v2/releases/1.0.0/rollback?skill_slug=rehearsal", "POST")
    ok, said = sync(*dirs)
    steps = (dirs[0] / "skill-packs" / "wrk_local" / "_default" / "rehearsal" / "current" / "execution.json")
    check(ok and workflow_on_computer(dirs[0]) == "1.0.0", f"workflow: after Roll back the computer lists {workflow_on_computer(dirs[0])}")
    check(steps.is_file() and "example.test/one" in steps.read_text(encoding="utf-8"), "workflow: and holds version 1's own steps")

    # ── B. engine update, damage, pull back ──────────────────────────────
    ship(two)
    _out, dirs = open_app()
    check(engine() == "app-v9.0.2" and sync(*dirs)[0], f"engine: an update arrives when Conxa is opened, and works ({engine()})")
    ship({**three, "files": [{**three["files"][0], "sha256": "0" * 64}]})
    out, dirs = open_app()
    check(not out["ok"] and engine() == "app-v9.0.2" and sync(*dirs)[0], f"engine: a damaged download is refused, the old one still works ({engine()})")
    ship(three)
    _out, dirs = open_app()
    ok, said = sync(*dirs)
    check(not ok, f"engine: a release that cannot start is seen as not working ({engine()}): {said.strip()[:160]}")
    ship(two)
    _out, dirs = open_app()
    check(engine() == "app-v9.0.2" and sync(*dirs)[0], f"engine: publishing the old version again pulls it back at the next opening ({engine()})")
    _out, dirs = open_app(online=False)
    check(engine() == "app-v9.0.2", f"engine: after a pull-back, opening Conxa with no internet keeps the good engine ({engine()})")


if __name__ == "__main__":
    sys.exit(main())
