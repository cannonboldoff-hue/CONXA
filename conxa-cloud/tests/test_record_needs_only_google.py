"""Owner, 2026-12-22: a record click needs only the group's Google sign-in. Any other app that is missing or expired is
signed in to inside the recording, and that sign-in is kept for the app when the recording is finished."""

from __future__ import annotations

import os
import sys
import threading

_PY_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python")
sys.path.insert(0, os.path.abspath(_PY_DIR))

import pytest  # noqa: E402

from conxa_core.config import settings  # noqa: E402
from conxa_core.storage.group_store import add_app, create_group, get_group, save_group, set_group_app_auth  # noqa: E402
from conxa_core.storage.workflow_store import create_workflow  # noqa: E402
from handlers.groups import group_auth_status  # noqa: E402
from handlers.protocol import _CommandError  # noqa: E402
from handlers.session import SessionMixin, google_needing_sign_in  # noqa: E402
import handlers.session as session_module  # noqa: E402

GOOGLE = ("Google", "https://accounts.google.com/", "https://myaccount.google.com/")
RENDER = ("Render", "https://render.test/login", "https://render.test/")


class _Harness(SessionMixin):
    def __init__(self):
        self._rec_lock = threading.Lock()
        self._active_recording = None
        self._loop = type("L", (), {"run": staticmethod(lambda _coro: None)})()


class _Sess:
    session_id = "sess1"

    def __init__(self, current_url=""):
        self.current_url = current_url

    def start(self):
        return None

    def stop(self):
        return None


@pytest.fixture()
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    return tmp_path


def _group(data_dir, *, google: str, render: str):
    """`google` / `render`: "none" (not in the group), "missing" (listed, never signed in), "ready" or "expired"."""
    group = create_group("Sales", workspace_id="wrk_local")
    for key, spec in (("google", GOOGLE), ("render", RENDER)):
        state = {"google": google, "render": render}[key]
        if state == "none":
            continue
        made = add_app(group.id, *spec)
        app = made.apps[-1]
        if state == "missing":
            continue
        path = data_dir / f"{app.id}.json"
        path.write_text('{"cookies": [], "origins": []}', encoding="utf-8")
        set_group_app_auth(group.id, app.id, str(path))
        if state == "expired":
            fresh = get_group(group.id)
            next(a for a in fresh.apps if a.id == app.id).last_error = "Session expired — sign in again."
            save_group(fresh)
    return get_group(group.id)


def _start(monkeypatch, group, *, landed="", probes=None, url="https://render.test/app"):
    workflow = create_workflow("Create a lead", url, group_id=group.id)
    monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync",
                        lambda targets, _apps, **_kw: {a.id: (probes or {}).get(a.id, "ready") for a in targets})
    monkeypatch.setattr(session_module._recorder_registry, "create", lambda **_kw: _Sess(landed))
    monkeypatch.setattr(session_module._recorder_registry, "pop", lambda _sid: None)
    return _Harness().cmd_start_recording({"workflow_id": workflow.id}, "rid")


@pytest.mark.parametrize("render", ["missing", "expired"])
def test_google_ready_and_another_app_missing_or_expired_starts_the_recording(data_dir, monkeypatch, render):
    group = _group(data_dir, google="ready", render=render)
    assert google_needing_sign_in(group) == []
    assert _start(monkeypatch, group)["session_id"] == "sess1"


@pytest.mark.parametrize("google", ["missing", "expired"])
def test_google_missing_or_expired_blocks_the_recording_and_names_only_google(data_dir, monkeypatch, google):
    group = _group(data_dir, google=google, render="ready")
    with pytest.raises(_CommandError) as err:
        _start(monkeypatch, group, probes={"google": "expired"})
    assert err.value.code == "auth_required" and "Google" in err.value.message and "Render" not in err.value.message


def test_a_group_with_no_google_app_has_no_start_gate(data_dir, monkeypatch):
    group = _group(data_dir, google="none", render="missing")
    assert google_needing_sign_in(group) == []
    assert _start(monkeypatch, group)["session_id"] == "sess1"


def test_start_ready_in_the_group_status_follows_google_alone(data_dir):
    assert group_auth_status(_group(data_dir, google="ready", render="expired"))["start_ready"] is True
    assert group_auth_status(_group(data_dir, google="expired", render="ready"))["start_ready"] is False
    assert group_auth_status(_group(data_dir, google="missing", render="ready"))["start_ready"] is False
    status = group_auth_status(_group(data_dir, google="none", render="missing"))
    assert status["start_ready"] is True and status["ready"] is False  # "ready" still means every app


def test_a_start_page_that_lands_on_another_apps_sign_in_page_opens_and_marks_the_app_expired(data_dir, monkeypatch):
    group = _group(data_dir, google="ready", render="ready")
    assert _start(monkeypatch, group, landed="https://render.test/login")["session_id"] == "sess1"
    app = next(a for a in get_group(group.id).apps if a.id == "render")
    assert app.last_error  # so the sign-in done in the recording is kept for it (recorded_sign_ins.add_and_learn)


def test_a_start_page_that_lands_on_googles_sign_in_page_is_still_refused(data_dir, monkeypatch):
    group = _group(data_dir, google="ready", render="ready")
    with pytest.raises(_CommandError) as err:
        _start(monkeypatch, group, landed="https://accounts.google.com/signin")
    assert err.value.code == "auth_required" and "Google" in err.value.message


def test_an_unreadable_sign_in_of_another_app_does_not_stop_the_recording(data_dir, monkeypatch):
    group = _group(data_dir, google="ready", render="ready")
    (data_dir / "render.json").write_text("not a saved sign-in", encoding="utf-8")
    assert _start(monkeypatch, group)["session_id"] == "sess1"
    assert next(a for a in get_group(group.id).apps if a.id == "render").last_error


def _recorded(tmp_path, monkeypatch, *, left_login_page: bool):
    """An expired Render with old cookies; the recording saw its sign-in page, and maybe got past it."""
    from conxa_compile.sign_in.recorded_sign_ins import add_and_learn

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    group = create_group("Sales", workspace_id="wrk_local")
    app = add_app(group.id, *RENDER).apps[-1]
    set_group_app_auth(group.id, app.id, str(tmp_path / "bucket.json"))
    fresh = get_group(group.id)
    fresh.apps[-1].last_error = "Session expired — sign in again."
    save_group(fresh)
    sess = type("S", (), {"browser_open": False, "current_url": "https://render.test/home",
                          "signed_in_pages": {"render.test": "https://render.test/home"} if left_login_page else {}})()
    return add_and_learn(group.id, [{"url": "https://render.test/login"}], sess, run=None)


def test_signing_in_again_inside_the_recording_connects_the_expired_app(tmp_path, monkeypatch):
    learned = _recorded(tmp_path, monkeypatch, left_login_page=True)
    assert [(i["app_id"], i["existing"], i["signed_in"]) for i in learned] == [("render", True, True)]


def test_only_seeing_the_sign_in_page_never_reconnects_an_expired_app(tmp_path, monkeypatch):
    """The old cookies are still in the recording's session: they must not be kept as a new sign-in."""
    learned = _recorded(tmp_path, monkeypatch, left_login_page=False)
    assert [(i["app_id"], i["signed_in"]) for i in learned] == [("render", False)]


PRACTICE = "https://render.test/practice/helpdesk/inbox"


def test_a_practice_demo_needs_the_practice_sign_in_before_recording(data_dir, monkeypatch):
    group = _group(data_dir, google="ready", render="missing")
    with pytest.raises(_CommandError) as err:
        _start(monkeypatch, group, url=PRACTICE)
    assert err.value.code == "auth_required" and "Render" in err.value.message


def test_a_practice_demo_never_asks_for_google(data_dir, monkeypatch):
    group = _group(data_dir, google="missing", render="ready")
    assert _start(monkeypatch, group, url=PRACTICE)["session_id"] == "sess1"
