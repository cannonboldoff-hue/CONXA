"""The admin's bell: dedupe, per-admin read marks, newest first."""

from conxa_core.config import settings
from conxa_core.db import db_set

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


def test_a_line_whose_fix_or_release_was_decided_reads_resolved(monkeypatch, tmp_path):
    from app.api.skillpack_storage import skillpack_versions_ns

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    db_set(skillpack_versions_ns("w1", "pay"), "1.0.1", {"version": "1.0.1", "status": "ready"})
    notices.add("w1", "ai_fix_waiting", "An AI fix is waiting for your approval.", "/fleet?tab=waiting", "ai_fix:w1:pay:1.0.1")
    notices.add("w1", "run_waiting", "A run waits.", "/workflows", "run_waiting:x")
    first = {n["kind"]: n["resolved"] for n in notices.listing("w1", "a")["notices"]}
    assert first == {"ai_fix_waiting": False, "run_waiting": False}
    db_set(skillpack_versions_ns("w1", "pay"), "1.0.1", {"version": "1.0.1", "status": "published"})
    assert {n["kind"]: n["resolved"] for n in notices.listing("w1", "a")["notices"]}["ai_fix_waiting"] is True


def test_old_approvals_routes_point_to_the_new_pages(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    notices.add("w1", "ai_fix_waiting", "x", "/approvals", "a:1")
    notices.add("w1", "workflow_waiting", "y", "/approvals", "b:1")
    routes = {n["kind"]: n["route"] for n in notices.listing("w1", "a")["notices"]}
    assert routes == {"ai_fix_waiting": "/fleet?tab=waiting", "workflow_waiting": "/workflows"}
