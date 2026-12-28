"""The bell: dedupe, route check, cap, and that a run's own message never reaches a note or the outbox."""

from __future__ import annotations

import os
import sys

import pytest

_PY_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python"))
sys.path.insert(0, _PY_DIR)

from conxa_core.config import settings  # noqa: E402
from conxa_compile.running import notices  # noqa: E402
from services import event_outbox  # noqa: E402


@pytest.fixture(autouse=True)
def _data(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)


def test_dedupe_until_read_route_check_and_cap():
    a = notices.add("run_waiting", "Pay is waiting for you.", "/my-workflows/w/pay", "run_waiting:1")
    assert a and notices.add("run_waiting", "again", "/chat", "run_waiting:1") is None
    notices.mark_read([a["id"]])
    assert notices.add("run_waiting", "again", "/chat", "run_waiting:1")
    for bad in ("https://evil.test", "chat", "/a b", "//x:y", "/a?b"):
        with pytest.raises(ValueError):
            notices.add("x", "t", bad)
    for n in range(250):
        notices.add("x", f"n{n}", "/chat")
    got = notices.list_()
    assert len(got["notices"]) == 200 and got["unread"] == 200 and "dedupe_key" not in got["notices"][0]
    assert notices.mark_read(None)["unread"] == 0


def test_a_runs_own_message_never_reaches_the_bell_or_the_outbox(monkeypatch):
    from handlers import notifications, my_workflows
    from handlers.my_workflows import MyWorkflowsMixin
    from handlers.cloud_sync import CloudSyncMixin
    from handlers.notifications import NotificationsMixin

    class App(MyWorkflowsMixin, NotificationsMixin, CloudSyncMixin):
        _cloud_json = None  # offline: the event is queued, not sent

    monkeypatch.setattr(notifications, "_emit_event", lambda *a, **k: None)
    App()._notify_run("Pay invoice", "Org_X", "pay", "L1", {"ok": False, "message": "ZZSECRET balance 4,200", "kind": "app_fault"})
    seen = str(notices.list_()) + str(event_outbox.pending())
    assert "ZZSECRET" not in seen and "4,200" not in seen
    row = notices.list_()["notices"][0]
    assert row["text"] == "Pay invoice didn't finish." and row["route"] == "/my-workflows/Org_X/pay"  # a mixed-case id is a fine in-app path
    assert event_outbox.pending()[0]["fields"] == {"skill": "pay", "kind": "app_fault", "result": "failed", "reason": "app_fault"}


def test_outbox_keeps_what_the_cloud_did_not_accept():
    one = event_outbox.add("run_failed", skill="a", workflow_id="w", message="ZZ")
    two = event_outbox.add("run_done", skill="b")
    assert "message" not in one["fields"] and event_outbox.add("unknown") is None
    assert event_outbox.flush(lambda *a, **k: {"accepted": [one["event_id"]]}) == 1
    assert [r["event_id"] for r in event_outbox.pending()] == [two["event_id"]]


def _flow(skill, version="1"):
    return {"workspace_id": "ws1", "skill": skill, "name": skill.title(), "version": version}


def test_released_and_updated_workflows_reach_the_bell_but_the_first_look_is_silent():
    notices.note_arrivals([_flow("pay")])
    assert notices.list_()["unread"] == 0  # a fresh install: nothing is new
    notices.note_arrivals([_flow("pay"), _flow("gst")])
    notices.note_arrivals([_flow("pay", "2"), _flow("gst")])
    texts = [n["text"] for n in notices.list_()["notices"]]
    assert "Gst is ready to run." in texts and "Pay has a new version." in texts
    notices.note_arrivals([_flow("pay", "2"), _flow("gst")])
    assert len(notices.list_()["notices"]) == 2  # nothing changed, nothing new
