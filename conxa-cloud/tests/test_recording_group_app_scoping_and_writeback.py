"""cmd_start_recording gates on the group's Google being connected and not
expired, and on nothing else (owner decisions 2026-12-05 and 2026-12-22: any other app is signed in to inside the recording), and a workflow recording writes an app's refreshed session back to its own
saved file only when the app's sign-in check confirms it is still signed in (2026-11-16)."""

from __future__ import annotations

import json
import os
import sys
import threading

_PY_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python")
sys.path.insert(0, os.path.abspath(_PY_DIR))

import pytest  # noqa: E402

from conxa_core.config import settings  # noqa: E402
from conxa_core.storage.group_store import add_app, create_group, get_group, set_group_app_auth  # noqa: E402
from conxa_core.storage.workflow_store import create_workflow  # noqa: E402
from conxa_compile.sign_in.saved_session import read_state  # noqa: E402
from handlers.protocol import _CommandError  # noqa: E402
from handlers.session import SessionMixin, _refresh_group_app_sessions  # noqa: E402
import handlers.session as session_module  # noqa: E402


@pytest.fixture()
def probe_says(monkeypatch):
    """The write-back runs at once (not on a thread) and the sign-in check answers `verdict` for every app."""
    def _set(verdict):
        monkeypatch.setattr(session_module, "_in_background", lambda fn: fn())
        monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync",
                            lambda targets, _apps, **_kw: {a.id: verdict for a in targets})
    return _set


class _Harness(SessionMixin):
    def __init__(self):
        self._rec_lock = threading.Lock()
        self._active_recording = None
        self._loop = type("L", (), {"run": staticmethod(lambda _coro: None)})()


class _FakeSess:
    session_id = "sess1"

    def start(self):
        return None

    def stop(self, discard=False):
        return None

    def snapshot_events(self):
        return [{"action": "click"}]


class _FakeSessWithTimestamps:
    """A recording whose events carry the real bridge.js action shape (nested
    ``action.timestamp``), unlike ``_FakeSess`` above — for tests that need a
    real recording_duration_seconds to come out of cmd_stop_recording."""

    session_id = "sess2"

    def stop(self):
        return None

    def snapshot_events(self):
        return [
            {"action": {"action": "click", "timestamp": "2026-01-01T00:00:00.000Z"}},
            {"action": {"action": "click", "timestamp": "2026-01-01T00:02:30.000Z"}},
        ]


@pytest.fixture()
def isolated_data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    return tmp_path


def _captured_app(isolated_data_dir, group_id, name, login_url, success_url, state_body):
    group = add_app(group_id, name, login_url, success_url)
    app = next(a for a in group.apps if a.name == name)
    state_path = isolated_data_dir / f"{app.id}.json"
    state_path.write_text(state_body, encoding="utf-8")
    return set_group_app_auth(group_id, app.id, str(state_path)), app.id


def _age_checked_at(group_id, app_id, seconds_ago):
    """set_group_app_auth stamps checked_at fresh on capture (a just-completed login
    is inherently verified), so a test that wants the recording gate to actually
    re-probe an app must first push checked_at outside the gate's TTL — otherwise
    the fresh capture itself makes the probe a no-op."""
    from conxa_core.storage import group_store as _gs

    group = _gs.get_group(group_id)
    app = next(a for a in group.apps if a.id == app_id)
    app.checked_at -= seconds_ago
    return _gs.save_group(group)


def test_unconnected_app_the_start_url_does_not_match_does_not_gate_recording(isolated_data_dir, monkeypatch):
    group = create_group("Sales", workspace_id="wrk_local")
    group = add_app(group.id, "Slack", "https://slack.test/login", "https://slack.test/")
    group, render_id = _captured_app(
        isolated_data_dir, group.id, "Render", "https://render.test/login", "https://render.test/", '{"cookies": [], "origins": []}'
    )
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)

    created = []
    monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync", lambda targets, _apps, **_kw: {a.id: "ready" for a in targets})
    monkeypatch.setattr(session_module._recorder_registry, "create", lambda **_kw: created.append(1) or _FakeSess())

    from handlers.session import group_apps_needing_sign_in

    assert group_apps_needing_sign_in(get_group(group.id), workflow) == []
    assert created == []


def test_recording_starts_once_every_group_app_is_signed_in(isolated_data_dir, monkeypatch):
    group = create_group("Sales", workspace_id="wrk_local")
    group, _ = _captured_app(
        isolated_data_dir, group.id, "Slack", "https://slack.test/login", "https://slack.test/", '{"cookies": [], "origins": []}'
    )
    group, _ = _captured_app(
        isolated_data_dir, group.id, "Render", "https://render.test/login", "https://render.test/", '{"cookies": [], "origins": []}'
    )
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)

    monkeypatch.setattr(session_module._recorder_registry, "create", lambda **_kw: _FakeSess())
    monkeypatch.setattr(session_module._recorder_registry, "pop", lambda _sid: None)

    h = _Harness()
    result = h.cmd_start_recording({"workflow_id": workflow.id}, "rid")
    assert result["session_id"] == "sess1"
    assert "warnings" not in result


def test_missing_google_gates_recording(isolated_data_dir, monkeypatch):
    group = create_group("Sales", workspace_id="wrk_local")
    group = add_app(group.id, "Google", "https://accounts.google.com/", "https://myaccount.google.com/")
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)

    h = _Harness()
    with pytest.raises(_CommandError) as exc_info:
        h.cmd_start_recording({"workflow_id": workflow.id}, "rid")
    assert exc_info.value.code == "auth_required"
    assert "Google" in exc_info.value.message


def test_workflow_on_an_unmatched_site_needs_no_sign_in(isolated_data_dir, monkeypatch):
    group = create_group("Sales", workspace_id="wrk_local")
    add_app(group.id, "Render", "https://render.test/login", "https://render.test/")
    workflow = create_workflow("Scrape a public page", "https://public.test/page", group_id=group.id)

    from handlers.session import group_apps_needing_sign_in

    assert group_apps_needing_sign_in(get_group(group.id), workflow) == []


def test_refresh_writes_rotated_session_back_and_drops_foreign_domain(isolated_data_dir, probe_says):
    probe_says("ready")
    group = create_group("Sales", workspace_id="wrk_local")
    group, app_id = _captured_app(
        isolated_data_dir,
        group.id,
        "Render",
        "https://render.test/login",
        "https://render.test/",
        json.dumps({"cookies": [{"name": "session", "domain": "render.test", "path": "/", "value": "old"}], "origins": []}),
    )
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)

    merged_dir = isolated_data_dir / "workflows" / workflow.id
    merged_dir.mkdir(parents=True)
    (merged_dir / "merged_group_state.json").write_text(
        json.dumps(
            {
                "cookies": [
                    {"name": "session", "domain": "render.test", "path": "/", "value": "new"},
                    {"name": "other", "domain": "other.test", "path": "/", "value": "foreign"},
                ],
                "origins": [],
            }
        ),
        encoding="utf-8",
    )

    before = get_group(group.id).apps[0].captured_at
    _refresh_group_app_sessions(workflow.id)
    after_group = get_group(group.id)
    after = after_group.apps[0]
    assert after.captured_at is not None and after.captured_at >= before
    assert after.last_error == ""
    assert after.checked_at is not None  # written back only because the sign-in check said "ready"

    saved = read_state(isolated_data_dir / f"{app_id}.json")
    assert saved["cookies"] == [{"name": "session", "domain": "render.test", "path": "/", "value": "new"}]
    assert not (isolated_data_dir / f"{app_id}.json.candidate").exists()


@pytest.mark.parametrize("verdict", ["expired", "unverified"])
def test_a_recording_that_ended_signed_out_never_replaces_the_saved_session(isolated_data_dir, probe_says, verdict):
    """the-internet's Logout rewrites rack.session under the same name: no cookie disappears, so only the app's own
    sign-in check can tell. Signed out (or a site Conxa cannot check) keeps the working session (WF-1 Leg B)."""
    probe_says(verdict)
    group = create_group("Sales", workspace_id="wrk_local")
    group, app_id = _captured_app(
        isolated_data_dir, group.id, "The Internet", "https://the-internet.test/login", "https://the-internet.test/secure",
        json.dumps({"cookies": [{"name": "rack.session", "domain": "the-internet.test", "path": "/", "value": "signed-in"}], "origins": []}),
    )
    workflow = create_workflow("Log out", "https://the-internet.test/secure", group_id=group.id)
    merged_dir = isolated_data_dir / "workflows" / workflow.id
    merged_dir.mkdir(parents=True)
    (merged_dir / "merged_group_state.json").write_text(json.dumps(
        {"cookies": [{"name": "rack.session", "domain": "the-internet.test", "path": "/", "value": "signed-out"}], "origins": []}),
        encoding="utf-8")

    _refresh_group_app_sessions(workflow.id)

    saved = read_state(isolated_data_dir / f"{app_id}.json")
    assert saved["cookies"][0]["value"] == "signed-in"
    assert not (isolated_data_dir / f"{app_id}.json.candidate").exists()


def test_refresh_is_a_noop_when_no_recording_ever_happened(isolated_data_dir):
    group = create_group("Sales", workspace_id="wrk_local")
    group, app_id = _captured_app(
        isolated_data_dir, group.id, "Render", "https://render.test/login", "https://render.test/", '{"cookies": [], "origins": []}'
    )
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)

    # No merged_group_state.json on disk for this workflow — must not raise.
    _refresh_group_app_sessions(workflow.id)

    saved = read_state(isolated_data_dir / f"{app_id}.json")
    assert saved == {"cookies": [], "origins": []}


def test_expired_google_blocks_recording(isolated_data_dir, monkeypatch):
    group = create_group("Sales", workspace_id="wrk_local")
    group, render_id = _captured_app(
        isolated_data_dir, group.id, "Google", "https://accounts.google.com/", "https://myaccount.google.com/", '{"cookies": [], "origins": []}'
    )
    _age_checked_at(group.id, render_id, 700)  # past the gate's probe TTL, so it re-checks
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)

    monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync", lambda targets, _apps, **_kw: {a.id: "expired" for a in targets})

    h = _Harness()
    with pytest.raises(_CommandError) as exc_info:
        h.cmd_start_recording({"workflow_id": workflow.id}, "rid")
    assert exc_info.value.code == "auth_required"
    assert "Google" in exc_info.value.message
    assert "expired" in exc_info.value.message


def test_unconfirmed_google_session_blocks_recording(isolated_data_dir, monkeypatch):
    """A saved session whose probe could not tell is not proof of sign-in: the browser must not open."""
    group = create_group("Sales", workspace_id="wrk_local")
    group, render_id = _captured_app(
        isolated_data_dir, group.id, "Google", "https://accounts.google.com/", "https://myaccount.google.com/", '{"cookies": [], "origins": []}'
    )
    _age_checked_at(group.id, render_id, 700)
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)
    created = []
    monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync", lambda targets, _apps, **_kw: {a.id: "unverified" for a in targets})
    monkeypatch.setattr(session_module._recorder_registry, "create", lambda **_kw: created.append(1) or _FakeSess())

    h = _Harness()
    with pytest.raises(_CommandError) as exc_info:
        h.cmd_start_recording({"workflow_id": workflow.id}, "rid")
    assert exc_info.value.code == "auth_required"
    assert "Google" in exc_info.value.message
    assert "confirmed" in exc_info.value.message
    assert created == []


def test_expired_sibling_app_does_not_block_recording(isolated_data_dir, monkeypatch):
    group = create_group("Sales", workspace_id="wrk_local")
    group, render_id = _captured_app(
        isolated_data_dir, group.id, "Render", "https://render.test/login", "https://render.test/", '{"cookies": [], "origins": []}'
    )
    group, slack_id = _captured_app(
        isolated_data_dir, group.id, "Slack", "https://slack.test/login", "https://slack.test/", '{"cookies": [], "origins": []}'
    )
    _age_checked_at(group.id, render_id, 700)
    _age_checked_at(group.id, slack_id, 700)
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)

    def _probe(app):
        return "expired" if app.name == "Slack" else "ready"

    monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync", lambda targets, _apps, **_kw: {a.id: _probe(a) for a in targets})

    from handlers.session import group_apps_needing_sign_in

    assert group_apps_needing_sign_in(get_group(group.id), workflow) == []


def test_a_discarded_recording_does_not_clear_an_expired_verdict(isolated_data_dir, monkeypatch):
    """Ending a recording copies the browser's cookies back. That used to stamp every app
    verified, so the next record click skipped the check and opened signed out."""
    group = create_group("Sales", workspace_id="wrk_local")
    group, slack_id = _captured_app(
        isolated_data_dir, group.id, "Google", "https://slack.test/login", "https://slack.test/",
        json.dumps({"cookies": [{"name": "s", "domain": "slack.test", "path": "/", "value": "dead"}], "origins": []}),
    )
    _age_checked_at(group.id, slack_id, 700)
    workflow = create_workflow("Create a lead", "https://slack.test/app", group_id=group.id)
    monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync", lambda targets, _apps, **_kw: {a.id: "expired" for a in targets})

    h = _Harness()
    with pytest.raises(_CommandError):
        h.cmd_start_recording({"workflow_id": workflow.id}, "rid")

    merged_dir = isolated_data_dir / "workflows" / workflow.id
    merged_dir.mkdir(parents=True, exist_ok=True)
    (merged_dir / "merged_group_state.json").write_text(
        json.dumps({"cookies": [{"name": "s", "domain": "slack.test", "path": "/", "value": "still-dead"}], "origins": []}),
        encoding="utf-8",
    )
    _refresh_group_app_sessions(workflow.id)

    with pytest.raises(_CommandError) as exc_info:
        h.cmd_start_recording({"workflow_id": workflow.id}, "rid")
    assert "Google" in exc_info.value.message


def test_recently_checked_app_is_not_reprobed(isolated_data_dir, monkeypatch):
    """checked_at within the TTL must skip the probe entirely — otherwise every
    record click launches a headless Chromium per captured app, which is exactly
    the cost the old always-probe design was removed for."""
    from conxa_core.storage.group_store import set_group_app_checked

    group = create_group("Sales", workspace_id="wrk_local")
    group, render_id = _captured_app(
        isolated_data_dir, group.id, "Render", "https://render.test/login", "https://render.test/", '{"cookies": [], "origins": []}'
    )
    set_group_app_checked(group.id, render_id, "ready")

    calls = []

    def _probe(app):
        calls.append(app.id)
        return "ready"

    monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync", lambda targets, _apps, **_kw: {a.id: _probe(a) for a in targets})
    monkeypatch.setattr(session_module._recorder_registry, "create", lambda **_kw: _FakeSess())
    monkeypatch.setattr(session_module._recorder_registry, "pop", lambda _sid: None)

    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)
    h = _Harness()
    h.cmd_start_recording({"workflow_id": workflow.id}, "rid")
    assert calls == []  # freshly checked — no probe needed


def test_stop_recording_writes_back_a_session_the_check_confirms(isolated_data_dir, monkeypatch, probe_says):
    probe_says("ready")
    group = create_group("Sales", workspace_id="wrk_local")
    group, app_id = _captured_app(
        isolated_data_dir,
        group.id,
        "Render",
        "https://render.test/login",
        "https://render.test/",
        json.dumps({"cookies": [{"name": "session", "domain": "render.test", "path": "/", "value": "old"}], "origins": []}),
    )
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)

    merged_dir = isolated_data_dir / "workflows" / workflow.id
    merged_dir.mkdir(parents=True)
    (merged_dir / "merged_group_state.json").write_text(
        json.dumps({"cookies": [{"name": "session", "domain": "render.test", "path": "/", "value": "new"}], "origins": []}),
        encoding="utf-8",
    )

    monkeypatch.setattr(session_module._recorder_registry, "get", lambda _sid: _FakeSess())

    h = _Harness()
    h.cmd_stop_recording({"session_id": "sess1", "workflow_id": workflow.id}, "rid")

    saved = read_state(isolated_data_dir / f"{app_id}.json")
    assert saved["cookies"][0]["value"] == "new"


def test_recording_duration_seconds_diffs_first_and_last_event_timestamp():
    from handlers.session import _recording_duration_seconds

    events = [
        {"action": {"action": "click", "timestamp": "2026-01-01T00:00:00.000Z"}},
        {"action": {"action": "click", "timestamp": "2026-01-01T00:00:05.500Z"}},
        {"action": {"action": "click", "timestamp": "2026-01-01T00:01:00.000Z"}},
    ]
    assert _recording_duration_seconds(events) == 60.0


def test_recording_duration_seconds_tolerates_malformed_or_missing_timestamps():
    from handlers.session import _recording_duration_seconds

    # events shaped like _FakeSess above — "action" a bare string, not a nested dict.
    assert _recording_duration_seconds([{"action": "click"}]) is None
    assert _recording_duration_seconds([{"action": {"timestamp": "not-a-date"}}]) is None
    assert _recording_duration_seconds([{}]) is None


def test_stop_recording_computes_and_saves_recording_duration(isolated_data_dir, monkeypatch):
    from conxa_core.storage.workflow_store import get_workflow

    workflow = create_workflow("Create a lead", "https://render.test/app")
    monkeypatch.setattr(session_module._recorder_registry, "get", lambda _sid: _FakeSessWithTimestamps())

    h = _Harness()
    h.cmd_stop_recording({"session_id": "sess2", "workflow_id": workflow.id}, "rid")

    saved = get_workflow(workflow.id)
    assert saved.recording_duration_seconds == 150.0  # 2:30 between the two events


def _saved(isolated_data_dir, app_id):
    return read_state(isolated_data_dir / f"{app_id}.json")


def _cookie(name, value):
    return {"name": name, "domain": "render.test", "path": "/", "value": value}


def _group_with_session(isolated_data_dir, session_keys):
    from conxa_core.storage.group_store import set_group_app_auth_definition

    group = create_group("Sales", workspace_id="wrk_local")
    group, app_id = _captured_app(
        isolated_data_dir, group.id, "Render", "https://render.test/login", "https://render.test/",
        json.dumps({"cookies": [_cookie("session", "good"), _cookie("user", "me")], "origins": []}),
    )
    set_group_app_auth_definition(group.id, app_id, {"session_keys": session_keys})
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)
    merged_dir = isolated_data_dir / "workflows" / workflow.id
    merged_dir.mkdir(parents=True)
    return group, app_id, workflow, merged_dir / "merged_group_state.json"


def test_write_back_keeps_saved_session_when_recording_ended_signed_out(isolated_data_dir):
    group, app_id, workflow, merged = _group_with_session(isolated_data_dir, ["session", "user"])
    merged.write_text(json.dumps({"cookies": [_cookie("session", "good"), _cookie("logged_in", "no")], "origins": []}), encoding="utf-8")

    _refresh_group_app_sessions(workflow.id)

    assert [c["name"] for c in _saved(isolated_data_dir, app_id)["cookies"]] == ["session", "user"]


def test_write_back_backs_up_the_previous_session(isolated_data_dir, probe_says):
    probe_says("ready")
    group, app_id, workflow, merged = _group_with_session(isolated_data_dir, ["session", "user"])
    merged.write_text(json.dumps({"cookies": [_cookie("session", "rotated"), _cookie("user", "me")], "origins": []}), encoding="utf-8")

    _refresh_group_app_sessions(workflow.id)

    assert _saved(isolated_data_dir, app_id)["cookies"][0]["value"] == "rotated"
    bak = read_state(isolated_data_dir / f"{app_id}.json.bak")
    assert bak["cookies"][0]["value"] == "good"


def test_cancel_recording_never_writes_sessions_back(isolated_data_dir, monkeypatch):
    group, app_id, workflow, merged = _group_with_session(isolated_data_dir, [])
    merged.write_text(json.dumps({"cookies": [_cookie("session", "anon")], "origins": []}), encoding="utf-8")
    monkeypatch.setattr(session_module._recorder_registry, "get", lambda _sid: _FakeSess())
    monkeypatch.setattr(session_module._recorder_registry, "pop", lambda _sid: None)

    _Harness().cmd_cancel_recording({"session_id": "sess1", "workflow_id": workflow.id}, "rid")

    assert _saved(isolated_data_dir, app_id)["cookies"][0]["value"] == "good"


class _LoginLandingSess(_FakeSess):
    current_url = "https://accounts.google.com/signin?continue=https%3A%2F%2Fwww.google.com%2F"


def test_recording_that_lands_on_googles_sign_in_is_rejected_then_loops_stop(isolated_data_dir, monkeypatch):
    """Only Google's sign-in is asked for before the browser opens (owner, 2026-12-22): another app's sign-in page is
    signed in to inside the recording (test_record_needs_only_google.py)."""
    group = create_group("Sales", workspace_id="wrk_local")
    group, app_id = _captured_app(isolated_data_dir, group.id, "Google", "https://accounts.google.com/", "https://myaccount.google.com/",
                                  '{"cookies": [], "origins": []}')
    workflow = create_workflow("Create a lead", "https://render.test/app", group_id=group.id)
    monkeypatch.setattr(session_module._recorder_registry, "create", lambda **_kw: _LoginLandingSess())
    monkeypatch.setattr(session_module._recorder_registry, "pop", lambda _sid: None)
    h = _Harness()

    with pytest.raises(_CommandError) as first:
        h.cmd_start_recording({"workflow_id": workflow.id}, "rid")
    assert first.value.code == "auth_required"
    app = next(a for a in get_group(group.id).apps if a.id == app_id)
    assert app.last_error  # the gate and the Check-all badge now agree it is expired
    assert h._active_recording is None

    set_group_app_auth(group.id, app_id, str(isolated_data_dir / f"{app_id}.json"))  # the person signs in again
    with pytest.raises(_CommandError) as second:
        h.cmd_start_recording({"workflow_id": workflow.id}, "rid")
    assert second.value.code == "sign_in_not_accepted"


class _OpenSess:
    """An open browser already holding the recorder: a half-done sign-in, or a real recording."""

    browser_open = True

    def __init__(self, auth_mode, pending=""):
        self.auth_mode = auth_mode
        self.storage_state_autosave_path = pending
        self.stopped = False

    def stop(self):
        self.stopped = True


@pytest.mark.parametrize("auth_mode", [True, False])
def test_a_left_over_sign_in_is_closed_but_a_real_recording_is_not(isolated_data_dir, monkeypatch, auth_mode):
    """EZ-07: an abandoned sign-in, shown nowhere, refused every recording as "already in progress"."""
    pending = isolated_data_dir / "a1.pending.json"
    pending.write_text("{}", encoding="utf-8")
    held = _OpenSess(auth_mode, str(pending))
    popped = []
    monkeypatch.setattr(session_module._recorder_registry, "get", lambda _sid: held)
    monkeypatch.setattr(session_module._recorder_registry, "pop", popped.append)
    monkeypatch.setattr(session_module._recorder_registry, "create", lambda **_kw: _FakeSess())

    h = _Harness()
    h._loop = type("L", (), {"run": staticmethod(lambda _coro: None)})()
    h._active_recording = "old"

    if not auth_mode:
        with pytest.raises(_CommandError) as exc_info:
            h.cmd_start_recording({"start_url": "https://a.test/"}, "rid")
        assert exc_info.value.code == "recording_in_progress"
        assert not held.stopped and pending.exists() and popped == []
        return
    assert h.cmd_start_recording({"start_url": "https://a.test/"}, "rid")["session_id"] == "sess1"
    assert held.stopped and popped == ["old"] and not pending.exists()


def test_a_sign_in_being_checked_is_not_taken_over(monkeypatch):
    """Done takes up to a minute and commands run side by side: a new recording must not close that sign-in."""
    held = _OpenSess(True)
    held.finishing = True
    monkeypatch.setattr(session_module._recorder_registry, "get", lambda _sid: held)
    h = _Harness()
    h._active_recording = "old"
    with pytest.raises(_CommandError) as exc_info:
        h.cmd_start_recording({"start_url": "https://a.test/"}, "rid")
    assert exc_info.value.code == "sign_in_checking"
    assert not held.stopped and h._active_recording == "old"


def test_done_holds_the_recorder_until_the_check_ends(monkeypatch):
    from handlers import groups

    sess = _OpenSess(True)
    popped, seen = [], []
    monkeypatch.setattr(groups._recorder_registry, "get", lambda _sid: sess)
    monkeypatch.setattr(groups._recorder_registry, "pop", popped.append)

    class _Host(groups.GroupsMixin, _Harness):
        def _finish_group_app_auth(self, _payload, _rid):
            sess.finished = True  # the browser is stopped; the pending file is still being dealt with
            seen.append((sess.finishing, self._active_recording, list(popped)))
            return {"confirmed": True}

    h = _Host()
    h._active_recording = "s1"
    assert h.cmd_finish_group_app_auth({"session_id": "s1"}, "rid") == {"confirmed": True}
    assert seen == [(True, "s1", [])]
    assert not sess.finishing and h._active_recording is None and popped == ["s1"]


def test_the_write_back_keeps_a_sign_in_saved_while_it_was_checking(isolated_data_dir, monkeypatch):
    """The check runs on a thread and finishes after the recorded sign-in joined the bucket: that sign-in stays."""
    from conxa_compile.sign_in.recorded_sign_ins import save_sign_ins
    from conxa_compile.sign_in.saved_session import write_state
    from conxa_core.storage.group_store import builder_bucket_path

    later = []
    monkeypatch.setattr(session_module, "_in_background", later.append)
    monkeypatch.setattr("conxa_compile.recorder.session_probe.check_group_sessions_sync",
                        lambda targets, _apps, **_kw: {a.id: "ready" for a in targets})
    google = {"name": "SID", "domain": ".google.com", "path": "/", "value": "old"}
    bucket = builder_bucket_path()
    bucket.parent.mkdir(parents=True, exist_ok=True)
    write_state(bucket, {"cookies": [google], "origins": []})
    group = create_group("Ops", workspace_id="wrk_local")
    google_id = add_app(group.id, "Google", "https://accounts.google.com/").apps[-1].id
    set_group_app_auth(group.id, google_id, str(bucket))
    hub_id = add_app(group.id, "HubSpot", "https://app.hubspot.com/login").apps[-1].id
    workflow = create_workflow("Add a contact", "https://app.hubspot.com/contacts", group_id=group.id)
    merged = isolated_data_dir / "workflows" / workflow.id / "merged_group_state.json"
    merged.parent.mkdir(parents=True)
    write_state(merged, {"cookies": [{**google, "value": "new"},
                                     {"name": "hubspotapi", "domain": ".hubspot.com", "path": "/", "value": "h"}], "origins": []})

    _refresh_group_app_sessions(workflow.id)
    save_sign_ins(group.id, [{"app_id": hub_id, "host": "app.hubspot.com", "definition": None}], merged)
    assert len(later) == 1
    later[0]()

    saved = {c["domain"]: c["value"] for c in read_state(bucket)["cookies"]}
    assert saved == {".google.com": "new", ".hubspot.com": "h"}
    hub = next(a for a in get_group(group.id).apps if a.id == hub_id)
    assert hub.captured_at and hub.person_confirmed_at and hub.last_error == ""
    assert hub.storage_state_path == str(bucket)
