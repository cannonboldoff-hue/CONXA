"""The admin's bell: dedupe, per-admin read marks, newest first."""

from conxa_core.config import settings

from app.services import notices


def test_dedupe_read_marks_and_order(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    a = notices.add("w1", "workflow_waiting", "Pay is waiting for your release.", "/approvals", "p:1")
    assert a and notices.add("w1", "workflow_waiting", "again", "/approvals", "p:1") is None
    b = notices.add("w1", "ai_fix_waiting", "An AI fix is waiting for your approval.", "/approvals", "f:1")
    out = notices.listing("w1", "admin-1")
    assert [n["id"] for n in out["notices"]] == [b["id"], a["id"]] and out["unread"] == 2
    notices.mark_read("w1", "admin-1", [a["id"]])
    assert notices.listing("w1", "admin-1")["unread"] == 1
    assert notices.listing("w1", "admin-2")["unread"] == 2  # read marks are per admin
    assert notices.mark_read("w1", "admin-1", None)["unread"] == 0
    assert notices.listing("w2", "admin-1")["notices"] == []  # one workspace never sees another's
