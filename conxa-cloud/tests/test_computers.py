"""A computer is one install_id. The plan limits them, only when one signs in (B.19)."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from app.main import app
from app.services import access
from app.services.saas import upsert_billing

from tests.test_access_approvals import ADMIN, EVE, ORG, RIA, SAM, _as, _claims, _delta, _live_skill, _setup_people  # noqa: F401

client = TestClient(app)


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr(settings, "plan_computers", json.dumps({"starter": 2}))
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    upsert_billing(ORG, {"plan": "starter"})


def _in(person: str, install: str):
    return client.post("/api/v1/computer-sign-in", json={"install_id": install, "device_name": install}, headers=_as(person))


def _people():
    for email in (RIA, SAM, EVE):
        row = access._new_person(email, roles={"runner": True}, status="active")
        access._save_person(ORG, row)


def test_the_limit_refuses_a_new_computer_and_not_one_already_signed_in():
    _people()
    assert _in(RIA, "m1").status_code == 200
    assert _in(SAM, "m2").status_code == 200
    third = _in(EVE, "m3")
    assert (third.status_code, third.json()["detail"]) == (409, "computer_limit")
    assert _in(RIA, "m1").status_code == 200
    from app.services import notices
    lines = [n for n in notices.listing(ORG, "u")["notices"] if n["kind"] == "computer_limit"]
    assert len(lines) == 1 and lines[0]["route"] == "/fleet?tab=computers"


def test_signing_out_a_computer_frees_its_place():
    _live_skill()
    first = _in(RIA, "m1")
    token = first.json()["token"]
    assert _in(SAM, "m2").status_code == 200
    access._save_person(ORG, access._new_person(EVE, roles={"runner": True}, status="active"))
    assert _in(EVE, "m3").status_code == 409
    assert client.post("/api/v1/computers/m1/sign-out", headers=ADMIN).status_code == 200
    assert _in(EVE, "m3").status_code == 200
    assert _delta(token, "m1").json()["skills"] == []


def test_an_existing_computer_survives_a_lowered_limit(monkeypatch):
    _live_skill()
    t1 = _in(RIA, "m1").json()["token"]
    _in(SAM, "m2")
    monkeypatch.setattr(settings, "plan_computers", json.dumps({"starter": 1}))
    assert [s["name"] for s in _delta(t1, "m1").json()["skills"]] == ["quote"]
    assert _in(RIA, "m1").status_code == 200 and _in(SAM, "m2").status_code == 200
    access._save_person(ORG, access._new_person(EVE, roles={"runner": True}, status="active"))
    assert _in(EVE, "m9").status_code == 409


def test_two_people_on_one_computer_use_one_place():
    _people()
    assert _in(RIA, "m1").status_code == 200 and _in(SAM, "m1").status_code == 200
    from app.services import agent_auth
    assert agent_auth.computer_count(ORG) == 1


def test_entitlements_show_computers_not_seats():
    _people()
    _in(RIA, "m1")
    meters = client.get("/api/v1/entitlements/current", headers=ADMIN).json()["meters"]
    assert meters["computers"]["used"] == 1 and meters["computers"]["limit"] == 2
    assert "seats" not in meters and "machines" not in meters


def test_computers_list_names_the_person_and_never_an_address():
    _people()
    _in(RIA, "m1")
    res = client.get("/api/v1/computers", headers=ADMIN)
    assert res.status_code == 200
    row = res.json()["computers"][0]
    assert row["computer_id"] == "m1" and row["person"]["email"] == RIA and row["status"] == "active" and "online" in row
    assert "last_ip" not in res.text
    assert client.get("/api/v1/computers", headers=_as(RIA)).status_code == 403
    assert client.post("/api/v1/computers/m1/sign-out", headers=_as(RIA)).status_code == 403


def test_a_computer_is_told_whether_the_plan_is_on():
    _live_skill()
    grant = _in(RIA, "m1").json()
    assert grant["plan"] == {"plan": "starter", "active": True, "paid_until": None}
    upsert_billing(ORG, {"plan": "free", "trial_started_at": 1})
    plan = _delta(grant["token"], "m1").json()["plan"]
    assert plan == {"plan": "free", "active": False, "paid_until": 1 + 14 * 86400}
