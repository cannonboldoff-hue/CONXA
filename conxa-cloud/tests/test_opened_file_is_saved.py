"""PG-02: a link can open a file (a .txt report) in a tab instead of downloading it. The recording saves it and keeps a
download step, the build ties that step to the click, and nothing says "downloaded" when no file was saved.

A real RecordingSession drives a headless Chromium, as in test_recorder_capture_races.py."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")

from tests import test_recorder_capture_races as races
from conxa_compile.compiler.build_review import _next_effect_cause
from conxa_compile.compiler.build_prepare import prepare_compile_events
from conxa_compile.compiler.destructive_semantics import undoable_by_effect
from conxa_compile.conversation import completion_checks
from conxa_compile.conversation.plain_words import with_no_file_note
from conxa_compile.recorder.session_common import _SAVE_OPEN_FILE_JS
from conxa_compile.recorder.session import RecordingSession
from conxa_core.models.skill_spec import SkillStep

REPORT = b"Scheme Code;NAV\r\n119551;10.5\r\n"
STYLE = "<style>a,button{position:absolute;left:20px;width:160px;height:40px;display:block}</style>"


class _Site(BaseHTTPRequestHandler):
    asked: list[str] = []

    def _send(self, kind: str, body: bytes, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        type(self).asked.append(self.path)
        if self.path.split("?")[0] == "/NAVAll.txt":
            self._send("text/plain", REPORT)
        elif self.path == "/once/NAVAll.txt":
            self._send("text/plain", REPORT if self.asked.count(self.path) == 1 else b"This link has expired")
        elif self.path == "/gone.txt":
            self._send("text/plain", b"not here", 404)
        elif self.path == "/made":
            self._send("text/plain", REPORT + b"ALL ACCOUNTS")  # what a plain request for the form's file would get
        elif self.path == "/preparing":
            self._send("text/html", b'<meta http-equiv="refresh" content="2;url=/NAVAll.txt">Preparing your report')
        elif self.path == "/page":
            self._send("text/html", b"<h1>Report</h1>")
        elif self.path == "/favicon.ico":
            self._send("text/plain", b"", 404)
        else:
            how = self.path.strip("/")
            link = {
                "new-tab": '<a target="_blank" href="/NAVAll.txt" style="top:20px">Report</a>',
                "same-tab": '<a href="/NAVAll.txt" style="top:20px">Report</a>',
                "one-time": '<a target="_blank" href="/once/NAVAll.txt" style="top:20px">Report</a>',
                "wait": '<a target="_blank" href="/preparing" style="top:20px">Report</a>',
                "script-form": '<form id="f" method="post" action="/made" target="_blank"></form><button type="button" '
                               'style="top:20px" onclick="document.getElementById(\'f\').submit()">Transfer funds</button>',
                "error": '<a target="_blank" href="/gone.txt" style="top:20px">Report</a>',
                "web-page": '<a target="_blank" href="/page" style="top:20px">Report</a>',
                "get-form": '<form action="/NAVAll.txt" target="_blank"><button name="d" value="1" style="top:20px">Report</button></form>',
                "form": '<form method="post" action="/made" target="_blank"><button style="top:20px">Report</button></form>',
            }[how]
            self._send("text/html", f"<!doctype html>{STYLE}{link}".encode())

    def do_POST(self):  # noqa: N802
        self._send("text/plain", REPORT)

    def log_message(self, *_a):
        pass


def _record(tmp_path, monkeypatch, how: str, wait: float = 5.0) -> tuple[RecordingSession, list[dict]]:
    monkeypatch.setattr(races, "_Site", _Site)
    _Site.asked = []
    server, port = races._site_and_headless_browser(monkeypatch)
    sess = RecordingSession(session_id=how, start_url=f"http://127.0.0.1:{server.server_address[1]}/{how}", data_root=tmp_path)
    try:
        try:
            asyncio.run(sess.start())
        except Exception as exc:  # pragma: no cover - depends on the local browser install
            pytest.skip(f"Chromium unavailable: {exc}")
        time.sleep(1.0)
        races._press(port, f"/{how}", "dl")
        time.sleep(wait)
        asyncio.run(sess.stop())
    finally:
        server.shutdown()
        server.server_close()
    return sess, [e if isinstance(e, dict) else e.model_dump(mode="json") for e in sess.snapshot_events()]


def _names(events: list[dict]) -> list[str]:
    return [str(e["action"]["action"]) for e in events]


@pytest.mark.parametrize("how, wait", [("new-tab", 5.0), ("same-tab", 5.0), ("new-tab", 1.0), ("get-form", 5.0),
                                       ("one-time", 5.0), ("wait", 7.0)],
                         ids=["new-tab", "same-tab", "stopped-at-once", "get-form", "one-time", "preparing"])
def test_a_file_that_opens_in_a_tab_is_saved_and_recorded(tmp_path, monkeypatch, how, wait):
    sess, events = _record(tmp_path, monkeypatch, how, wait)
    assert _names(events).count("download_observed") == 1, (_names(events), sess.binding_errors)
    value = json.loads(events[_names(events).index("download_observed")]["action"]["value"])
    assert (value["suggested_filename"], value["opened_in_tab"]) == ("NAVAll.txt", True)
    assert (sess._downloads_dir / "NAVAll.txt").read_bytes() == REPORT
    assert sum("NAVAll.txt" in path for path in _Site.asked) == 1  # the site is never asked for the file again

    built = prepare_compile_events(events, {})
    click = next(e for e in built if e["action"]["action"] == "click")
    assert click["extras"]["caused_download"] is True
    assert _names(built)[-1] == "download_observed"
    doc = {"skills": [{"steps": [{"action": n, "validation": {}} for n in _names(built)]}]}
    assert completion_checks._ends_in_download(doc)  # the file is the proof: no words on a screen are asked for


@pytest.mark.parametrize("how", ["form", "script-form"])
def test_a_file_a_press_posted_for_is_saved_but_the_press_is_not_called_undoable(tmp_path, monkeypatch, how):
    """The file is the one the form got, and a receipt in a tab never proves that a press only downloads."""
    sess, events = _record(tmp_path, monkeypatch, how)
    value = json.loads(events[_names(events).index("download_observed")]["action"]["value"])
    assert (value["suggested_filename"], value["posted"]) == ("made.txt", True)
    assert (sess._downloads_dir / "made.txt").read_bytes() == REPORT
    assert "/made" not in _Site.asked
    click = next(e for e in prepare_compile_events(events, {}) if e["action"]["action"] == "click")
    assert "caused_download" not in click["extras"] and click["extras"]["form_method"] == "post"
    assert undoable_by_effect(click, {}) is False


def _pressed(download: dict, **extras) -> dict:
    events = [{"action": {"action": "click"}, "extras": {"sequence": 1, **extras}, "target": {"inner_text": "Report"}},
              {"action": {"action": "popup"}, "extras": {"sequence": 2}},
              {"action": {"action": "download_observed", "value": json.dumps(download)}, "extras": {"sequence": 3}}]
    return prepare_compile_events(events, {})[0]["extras"]


def test_only_a_link_or_a_get_form_is_known_to_do_nothing_but_open_its_file():
    opened = {"url": "https://x.test/a.txt", "opened_in_tab": True}
    assert _pressed(opened, link_get=True)["caused_download"] is True
    assert _pressed(opened, form_method="get")["caused_download"] is True
    assert "caused_download" not in _pressed(opened)
    assert "caused_download" not in _pressed({**opened, "posted": True}, link_get=True)
    assert _pressed({"url": "https://x.test/a.csv"})["caused_download"] is True  # an ordinary download, as before


@pytest.mark.parametrize("how", ["error", "web-page"])
def test_nothing_that_is_not_a_saved_file_becomes_a_download(tmp_path, monkeypatch, how):
    """An error and a web page stay as they were."""
    _sess, events = _record(tmp_path, monkeypatch, how)
    assert "click" in _names(events) and "popup" in _names(events)
    assert "download_observed" not in _names(events)


def test_the_recorder_and_the_runtime_save_an_open_file_the_same_way():
    source = (Path(__file__).resolve().parents[2] / "runtime" / "app" / "page_scripts.js").read_text(encoding="utf-8")
    assert _SAVE_OPEN_FILE_JS in source


def test_the_click_is_known_to_cause_the_file_past_its_tab():
    steps = [SkillStep(action={"action": a}) for a in ("click", "tab_open", "popup", "download_observed")]
    assert _next_effect_cause(steps, 0) == "file_download"
    assert _next_effect_cause([steps[0], steps[1], steps[2], steps[0]], 0) is None


def test_an_engine_that_cannot_save_an_open_file_refuses_the_workflow():
    from conxa_compile.packaging.skill_package_builder_output import execution_capabilities

    value = json.dumps({"url": "https://x.test/a.txt", "suggested_filename": "a.txt", "opened_in_tab": True})
    assert execution_capabilities([{"type": "download_observed", "value": value}]) == ["opened_file"]
    assert execution_capabilities([{"type": "download_observed", "value": '{"url": "https://x.test/a.txt"}'}]) == []
    version = Path(__file__).resolve().parents[2] / "runtime" / "app" / "version.json"
    assert "opened_file" in json.loads(version.read_text(encoding="utf-8"))["capabilities"]


def test_a_message_never_claims_a_file_that_was_not_saved():
    said = "You opened the page and downloaded the Complete NAV Report."
    assert "No file was saved" in with_no_file_note(said, saved=False)
    assert with_no_file_note(said, saved=True) == said
    assert with_no_file_note("You opened the report.", saved=False) == "You opened the report."
