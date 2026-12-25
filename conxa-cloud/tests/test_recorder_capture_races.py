"""What only a real browser shows about the recorder: BUILD-47 (the same actions must record in the same order every
time) and EXEC-26 (a page's own OK/Cancel box during sign-in goes to the person).

A real RecordingSession drives a headless Chromium. The "person" is a second DevTools connection, so the clicks do
not wait for the recorder thread (a download being saved must not delay the next click, or there is no race).
"""

from __future__ import annotations

import asyncio
import json
import socket
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

pytest.importorskip("playwright.sync_api")
websockets_sync = pytest.importorskip("websockets.sync.client")

from playwright.sync_api import BrowserType

from conxa_compile.recorder.session import RecordingSession

PAGE = """<!doctype html><title>races</title>
<style>a,button{position:absolute;left:20px;width:160px;height:40px;display:block}</style>
<a id="dl" href="/file" style="top:20px">Download</a>
<button id="plain" style="top:100px">Plain</button>
<a id="pop" href="#" style="top:180px" onclick="window.open('/popup');return false">Popup</a>"""
POPUP = """<!doctype html><title>popup</title>
<button id="inpop" style="position:absolute;left:20px;top:20px;width:160px;height:40px">In popup</button>"""
LOGIN = """<!doctype html><title>sign in</title>
<button id="signin" style="position:absolute;left:20px;top:20px;width:160px;height:40px"
 onclick="location='/home'">Sign in</button>"""
HOME = """<!doctype html><title>home</title>
<script>const ok = confirm('Already signed in elsewhere. Continue?'); fetch('/answer?ok=' + ok);</script>"""
_REAL_LAUNCH = BrowserType.launch
POINTS = {"signin": (100, 40), "dl": (100, 40), "plain": (100, 120), "pop": (100, 200), "inpop": (100, 40)}


class _Site(BaseHTTPRequestHandler):
    head_delay = 0.0  # seconds before the server answers at all
    body_delay = 0.0  # seconds between the file's headers and its body

    answers: list[str] = []

    def do_GET(self):  # noqa: N802
        if self.path.startswith("/answer"):
            self.answers.append(self.path.split("=", 1)[1])
        if self.path in ("/login", "/home"):
            self._page(LOGIN if self.path == "/login" else HOME)
            return
        if self.path == "/file":
            time.sleep(self.head_delay)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition", 'attachment; filename="report.txt"')
            self.send_header("Content-Length", "5")
            self.end_headers()
            self.wfile.flush()
            time.sleep(self.body_delay)
            self.wfile.write(b"hello")
            return
        self._page(POPUP if self.path == "/popup" else PAGE)

    def _page(self, html: str):
        body = html.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _press(port: int, url_end: str, name: str, settle: float = 0.0) -> None:
    deadline = time.monotonic() + 10
    while True:
        targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=5))
        found = [t for t in targets if t.get("type") == "page" and t["url"].rstrip("#").endswith(url_end)]
        if found:
            break
        assert time.monotonic() < deadline, f"no page ending {url_end}: {[t['url'] for t in targets]}"
        time.sleep(0.05)
    time.sleep(settle)  # a person cannot press in a tab that has not drawn yet
    x, y = POINTS[name]
    with websockets_sync.connect(found[0]["webSocketDebuggerUrl"], max_size=None) as ws:
        for i, kind in enumerate(("mouseMoved", "mousePressed", "mouseReleased"), 1):
            params = {"type": kind, "x": x, "y": y}
            if kind != "mouseMoved":
                params.update(button="left", clickCount=1)
            ws.send(json.dumps({"id": i, "method": "Input.dispatchMouseEvent", "params": params}))
            while json.loads(ws.recv(timeout=10)).get("id") != i:
                pass


def _site_and_headless_browser(monkeypatch) -> tuple[ThreadingHTTPServer, int]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Site)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = _free_port()

    def _headless(self, *args, **kwargs):
        kwargs["headless"] = True
        kwargs["args"] = [*(kwargs.get("args") or []), f"--remote-debugging-port={port}"]
        return _REAL_LAUNCH(self, *args, **kwargs)

    monkeypatch.setattr(BrowserType, "launch", _headless)
    return server, port


def _record(tmp_path, monkeypatch, run: str, gap: float) -> list[tuple[str, str, str]]:
    server, port = _site_and_headless_browser(monkeypatch)
    base = f"http://127.0.0.1:{server.server_address[1]}"
    sess = RecordingSession(session_id=run, start_url=f"{base}/", data_root=tmp_path)
    try:
        try:
            asyncio.run(sess.start())
        except Exception as exc:  # pragma: no cover - depends on the local browser install
            pytest.skip(f"Chromium unavailable: {exc}")
        time.sleep(1.0)  # the bridge is installed and the page is idle
        _press(port, f":{server.server_address[1]}/", "dl")
        time.sleep(gap)
        _press(port, f":{server.server_address[1]}/", "plain")
        time.sleep(gap)
        _press(port, f":{server.server_address[1]}/", "pop")
        _press(port, "/popup", "inpop", settle=1.0)
        time.sleep(2.0 + _Site.head_delay + _Site.body_delay)
        asyncio.run(sess.stop())
    finally:
        server.shutdown()
        server.server_close()
    assert not [e for e in sess.binding_errors if "download" in e or "popup" in e], sess.binding_errors
    return [
        (e["action"]["action"], str((e.get("target") or {}).get("id") or ""), str((e.get("tab") or {}).get("id") or ""))
        for e in sess.snapshot_events()
        if e["action"]["action"] in ("click", "download_observed", "popup")
    ]


EXPECTED = [
    ("click", "dl", "tab_0"),
    ("download_observed", "", "tab_0"),
    ("click", "plain", "tab_0"),
    ("click", "pop", "tab_0"),
    ("popup", "", "tab_1"),
    ("click", "inpop", "tab_1"),
]


@pytest.mark.parametrize(
    "gap, head_delay, body_delay",
    [(0.4, 0.0, 0.0), (0.4, 0.0, 1.5), (0.1, 0.0, 0.0), (0.4, 1.5, 0.0)],
    ids=["small-file", "file-still-saving-at-the-next-click", "quick-next-click", "server-slow-to-answer"],
)
def test_a_download_and_a_popup_record_in_the_order_the_person_acted(tmp_path, monkeypatch, gap, head_delay, body_delay):
    monkeypatch.setattr(_Site, "head_delay", head_delay)
    monkeypatch.setattr(_Site, "body_delay", body_delay)
    run = f"race-{int(gap * 10)}-{int(head_delay * 10)}-{int(body_delay * 10)}"
    assert _record(tmp_path, monkeypatch, run, gap) == EXPECTED


def test_five_recordings_of_the_same_actions_give_the_same_order(tmp_path, monkeypatch):
    runs = [_record(tmp_path / str(i), monkeypatch, f"same-{i}", 0.4) for i in range(5)]
    assert all(r == EXPECTED for r in runs), runs


@pytest.mark.parametrize("accepted", [True, False], ids=["ok", "cancel"])
def test_a_box_the_sign_in_page_asks_is_answered_by_the_person(tmp_path, monkeypatch, accepted):
    monkeypatch.setattr(_Site, "answers", [])
    server, port = _site_and_headless_browser(monkeypatch)
    base = f"http://127.0.0.1:{server.server_address[1]}"
    sess = RecordingSession(session_id=f"signin-{accepted}", start_url=f"{base}/login", data_root=tmp_path,
                            auth_mode=True, storage_state_autosave_path=str(tmp_path / "state.json"))
    asked: list[tuple[str, str]] = []

    def _person(request_id, dialog_type, message, _default):
        asked.append((dialog_type, message))
        sess.resolve_js_dialog(request_id, accepted, "")

    sess.on_js_dialog_request = _person
    try:
        try:
            asyncio.run(sess.start())
        except Exception as exc:  # pragma: no cover - depends on the local browser install
            pytest.skip(f"Chromium unavailable: {exc}")
        time.sleep(1.0)
        _press(port, "/login", "signin")
        deadline = time.monotonic() + 10
        while not _Site.answers and time.monotonic() < deadline:
            time.sleep(0.1)
        time.sleep(1.5)  # the address changed, so the session is saved: a held box must not have wedged that
        asyncio.run(sess.stop())
    finally:
        server.shutdown()
        server.server_close()
    assert asked == [("confirm", "Already signed in elsewhere. Continue?")]
    assert _Site.answers == [str(accepted).lower()]
    assert sess.snapshot_events() == []  # a sign-in records nothing
    assert sess.auth_captured and (tmp_path / "state.json").is_file()


def test_a_discarded_recording_closes_without_waiting_for_its_last_steps(tmp_path, monkeypatch):
    """PG-12: Finish waits at least 5 s for late steps and then writes the video; Discard keeps neither."""
    server, _port = _site_and_headless_browser(monkeypatch)
    sess = RecordingSession(session_id="thrown-away", start_url=f"http://127.0.0.1:{server.server_address[1]}/", data_root=tmp_path)
    monkeypatch.setattr(sess, "_final_drain_sync", lambda: pytest.fail("the last steps were waited for"))
    try:
        try:
            asyncio.run(sess.start())
        except Exception as exc:  # pragma: no cover - depends on the local browser install
            pytest.skip(f"Chromium unavailable: {exc}")
        asyncio.run(sess.stop(discard=True))
    finally:
        server.shutdown()
        server.server_close()
    assert not sess.browser_open and not (tmp_path / "sessions" / "thrown-away" / "videos.json").exists()
    assert not [e for e in sess.binding_errors if "video" in e or "start_error" in e], sess.binding_errors
