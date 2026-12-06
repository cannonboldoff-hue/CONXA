"""Audit events from the computer: kept once, only as codes, ids and counts."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conxa_core.audit_events import clean_fields
from conxa_core.config import settings
from conxa_core.db import db_list

from app.main import app

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "conxa-builder" / "python"))
from services import event_outbox  # noqa: E402

client = TestClient(app)
ORG = "org_events"
HEAD = {"Authorization": "Bearer sam@x.test|member|studio"}


def _claims(token: str) -> dict:
    email, role, kind = token.split("|")
    claims = {"sub": "u_" + email.split("@")[0], "org_id": ORG, "org_role": f"org:{role}", "email": email}
    if kind == "studio":
        claims["client_id"] = settings.clerk_studio_client_ids.split(",")[0]
    return claims


@pytest.fixture()
def cloud(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)


def test_fields_keep_only_codes_ids_and_numbers():
    got = clean_fields({"workflow_id": "w_1", "skill": "pay-invoice", "result": "ok", "count": 3,
                        "message": "ZZ", "reason": "typed value 4,200", "step": "a b", "duration_ms": 12})
    assert got == {"workflow_id": "w_1", "skill": "pay-invoice", "result": "ok", "count": 3, "duration_ms": 12}


def test_an_event_is_kept_once_and_a_repeat_makes_no_second_line(cloud):
    ev = {"event_id": "abcdef123456", "kind": "wf_created", "at": 1, "fields": {"workflow_id": "w1", "message": "ZZ"}}
    first = client.post("/api/v1/events", json={"events": [ev]}, headers=HEAD)
    again = client.post("/api/v1/events", json={"events": [ev]}, headers=HEAD)
    assert first.json()["accepted"] == again.json()["accepted"] == ["abcdef123456"]
    rows = [r for month in db_list(f"audit/{ORG}") for r in month if r["action"] == "wf_created"]
    assert len(rows) == 1 and "message" not in rows[0]["metadata"] and rows[0]["metadata"]["area"] == "build"


def test_an_unknown_kind_is_dropped_but_acknowledged(cloud):
    ev = {"event_id": "unknown00001", "kind": "made_up", "fields": {}}
    assert client.post("/api/v1/events", json={"events": [ev]}, headers=HEAD).json()["accepted"] == ["unknown00001"]


def test_outbox_sends_what_waits_and_forgets_it_once_accepted(cloud, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path / "pc")
    row = event_outbox.add("run_started", skill="pay", trigger="manual", note="ZZ")
    assert row and "note" not in row["fields"]

    def call(path, *, method="GET", body=None):
        monkeypatch.setattr(settings, "data_dir", tmp_path)
        try:
            return client.request(method, path, json=body, headers=HEAD).json()
        finally:
            monkeypatch.setattr(settings, "data_dir", tmp_path / "pc")

    assert event_outbox.flush(call) == 1 and event_outbox.pending() == []



def test_a_version_needs_a_passed_test_of_the_workflow_as_it_stands(cloud):
    from app.services.saas import upsert_billing  # noqa: PLC0415

    upsert_billing(ORG, {"plan": "starter"})
    sha = "a" * 64
    send = lambda e: client.post("/api/v1/events", json={"events": [e]}, headers=HEAD)  # noqa: E731
    publish = lambda s: client.post("/api/v1/workflows/publish", headers=HEAD, json={  # noqa: E731
        "skill_slug": "quote", "workflow_id": "w1", "skill_pack_version": "1.0.1", "skill_sha": s,
        "files": [{"path": "x.json", "content_base64": "e30="}]})
    assert publish(sha).json()["detail"] == "test_required"  # no test on record
    send({"event_id": "test0000001", "kind": "test_finished", "at": 5,
          "fields": {"workflow_id": "w1", "skill_sha": sha, "outcome": "passed"}})
    assert publish(sha).json().get("detail") != "test_required"
    assert publish("b" * 64).json()["detail"] == "test_required"  # edited since the test
    send({"event_id": "test0000002", "kind": "test_finished", "at": 9,
          "fields": {"workflow_id": "w1", "skill_sha": sha, "outcome": "failed"}})
    assert publish(sha).json()["detail"] == "test_required"  # the newest test failed
    send({"event_id": "test0000003", "kind": "test_finished", "at": 7,
          "fields": {"workflow_id": "w1", "skill_sha": sha, "outcome": "passed"}})
    assert publish(sha).json()["detail"] == "test_required"  # an older event never replaces a newer one
