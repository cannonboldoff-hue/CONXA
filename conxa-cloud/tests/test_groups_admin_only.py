"""Only the admin makes, renames and deletes groups, on the website (D5)."""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_get
from app.api import approval_routes
from app.api.skillpack_storage import get_known_group, save_known_group, skillpack_known_groups_ns
from app.main import app
from app.services import access
from app.services.saas import audit_events_for, upsert_billing, Principal

from tests.test_access_approvals import (
    ADMIN, BUILDER, HR, ORG, RIA, SALES, SAM, SLUG, _as, _claims, _delta, _make_group, _publish, _release, _setup_people,
)

client = TestClient(app)


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    upsert_billing(ORG, {"plan": "starter"})


def _actions() -> list[str]:
    return [e["action"] for e in client.get("/api/v1/audit-events", headers=ADMIN).json()["audit_events"]]


def test_the_admin_creates_a_group_that_needs_no_approval():
    upsert_billing(ORG, {"plan": "pro"})
    res = client.post("/api/v1/groups", json={"name": "GST Team"}, headers=ADMIN)
    assert res.status_code == 200, res.text
    gid = res.json()["group_id"]
    assert len(gid) == 36 and get_known_group(SLUG, gid)["status"] == "approved"
    from conxa_core.storage.skill_pack_store import get_skill_pack
    assert get_skill_pack(ORG) is not None and "group_created" in _actions()


def test_a_name_already_used_is_refused_whatever_its_case():
    client.post("/api/v1/groups", json={"name": "GST Team"}, headers=ADMIN)
    res = client.post("/api/v1/groups", json={"name": "gst  team"}, headers=ADMIN)
    assert (res.status_code, res.json()["detail"]) == (409, "group_name_taken")
    res = client.post("/api/v1/groups", json={"name": "   "}, headers=ADMIN)
    assert (res.status_code, res.json()["detail"]) == (400, "group_name_required")
    gid = client.post("/api/v1/groups", json={"name": "Old"}, headers=ADMIN).json()["group_id"]
    row = get_known_group(SLUG, gid)
    save_known_group({**row, "status": "deleted"})
    assert client.post("/api/v1/groups", json={"name": "Old"}, headers=ADMIN).status_code == 200


def test_rename_keeps_the_id_the_people_and_the_computer_folder():
    upsert_billing(ORG, {"plan": "pro"})
    _setup_people_in_new_group = client.post("/api/v1/groups", json={"name": "Sales"}, headers=ADMIN).json()["group_id"]
    gid = _setup_people_in_new_group
    access._save_person(ORG, access._new_person(SAM, roles={"builder": True}, status="active"))
    access.grant(ORG, gid, SAM, ["view", "create", "edit", "submit"])
    assert _publish("quote", "1.0.0", gid).status_code == 200
    assert _release("quote", "1.0.0").status_code == 200
    from app.api.skillpack_storage import read_pack_json_mirror
    folder = read_pack_json_mirror(SLUG)["skill_groups"]["quote"]
    before = access.get_group_access(ORG, gid)
    assert client.patch(f"/api/v1/groups/{gid}", json={"name": "Revenue"}, headers=ADMIN).json()["name"] == "Revenue"
    assert _publish("quote", "1.1.0", gid, marker="b").status_code == 200
    assert _release("quote", "1.1.0").status_code == 200
    assert read_pack_json_mirror(SLUG)["skill_groups"]["quote"] == folder
    assert access.get_group_access(ORG, gid) == before
    assert "group_renamed" in _actions()
    assert client.patch(f"/api/v1/groups/{gid}", json={"name": "revenue"}, headers=ADMIN).status_code == 200  # own name
    assert client.patch("/api/v1/groups/nope", json={"name": "x"}, headers=ADMIN).status_code == 404


def test_group_routes_are_admin_only():
    gid = client.post("/api/v1/groups", json={"name": "Sales"}, headers=ADMIN).json()["group_id"]
    assert client.post("/api/v1/groups", json={"name": "X"}, headers=BUILDER).status_code == 403
    assert client.patch(f"/api/v1/groups/{gid}", json={"name": "X"}, headers=BUILDER).status_code == 403


def test_the_app_can_no_longer_add_or_rename_a_group():
    _setup_people()
    _make_group(SALES, "Sales")
    put = lambda gid, name: client.put(f"/api/v1/workflows/v2/groups/{gid}", json={"group_name": name}, headers=BUILDER)  # noqa: E731
    assert put(HR, "HR").json()["detail"] == "groups_admin_only"
    assert put(SALES, "Revenue").json()["detail"] == "groups_admin_only"
    assert put(SALES, "Sales").status_code == 200
    assert get_known_group(SLUG, SALES)["group_name"] == "Sales"
    assert put("_default", "Default").status_code == 200


def test_group_requests_left_from_before_are_closed_once():
    save_known_group({"slug": SLUG, "group_id": "g-pending", "group_name": "Asked", "status": "pending"})
    save_known_group({"slug": SLUG, "group_id": "g-ok", "group_name": "Kept", "status": "approved", "pending_name": "Renamed"})
    approval_routes.close_group_requests(ORG)
    pending = get_known_group(SLUG, "g-pending")
    assert (pending["status"], pending["previous_status"], pending["reason"]) == ("deleted", "approved", "request_closed")
    ok = get_known_group(SLUG, "g-ok")
    assert "pending_name" not in ok and ok["group_name"] == "Kept" and ok["status"] == "approved"
    save_known_group({**pending, "status": "approved"})
    approval_routes.close_group_requests(ORG)                    # a second call changes nothing
    assert get_known_group(SLUG, "g-pending")["status"] == "approved"
    save_known_group({**get_known_group(SLUG, "g-pending"), "status": "deleted", "previous_status": "approved"})
    assert client.post("/api/v1/groups/g-pending/restore", headers=ADMIN).status_code == 200
    assert get_known_group(SLUG, "g-pending")["status"] == "approved"


def test_the_old_group_decision_route_is_gone():
    assert client.post("/api/v1/approvals/groups/x", json={"decision": "approve"}, headers=ADMIN).status_code in (404, 405)
    assert "groups" not in client.get("/api/v1/approvals", headers=ADMIN).json()


def test_release_needs_a_group_when_the_version_has_none():
    _setup_people()
    _make_group(SALES, "Sales")
    assert _publish("quote", "1.0.0", "_default").status_code == 200
    res = _release("quote", "1.0.0")
    assert (res.status_code, res.json()["detail"]) == (409, "group_required")
    url = "/api/v1/workflows/v2/releases/1.0.0/release?skill_slug=quote"
    assert client.post(url, json={"group_id": SALES}, headers=BUILDER).status_code == 403
    assert client.post(url, json={"group_id": "nope"}, headers=ADMIN).status_code == 404
    assert client.post(url, json={"group_id": SALES}, headers=ADMIN).status_code == 200
    assert access.groups_for_email(ORG, RIA).get(SALES)
    token = client.post("/api/v1/computer-sign-in", json={"install_id": "m1"}, headers=_as(RIA)).json()["token"]
    assert [s["name"] for s in _delta(token).json()["skills"]] == ["quote"]


def test_a_workflow_sent_from_the_default_group_shows_on_the_admin_workflows_page():
    _setup_people()
    assert _publish("quote", "1.0.0", "_default").status_code == 200
    groups = client.get("/api/v1/groups/summary", headers=ADMIN).json()["groups"]
    assert [g["workflows"] for g in groups if g["group_id"] == "_default"] == [1]
    rows = client.get("/api/v1/workflows/summary?group=_default", headers=ADMIN).json()["rows"]
    assert [r["skill_slug"] for r in rows] == ["quote"]
