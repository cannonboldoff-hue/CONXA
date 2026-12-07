"""The company sign-up form and the profile gate (B.17)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from app.main import app
from app.services import access, clerk_api
from app.services.saas import upsert_billing

from tests.test_access_approvals import ORG, STUDIO, _as, _claims

client = TestClient(app)

GOOD = {"company_name": "Acme CA", "first_name": "Asha", "last_name": "Rao", "phone": "+919876543210", "position": "owner"}
NEWBIE = {"Authorization": "Bearer asha@new.test|admin|dashboard"}


def _personal(token: str) -> dict:
    email, _role, kind = token.split("|")
    return {"sub": "u_asha", "email": email}


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _personal)
    upsert_billing(ORG, {"plan": "starter"})


@pytest.fixture
def clerk_calls(monkeypatch):
    calls: list[tuple] = []
    monkeypatch.setattr(clerk_api, "create_organization", lambda name, by: calls.append((name, by)) or "org_new1")
    return calls


def _post(body: dict, headers=NEWBIE):
    return client.post("/api/v1/onboarding", json=body, headers=headers)


@pytest.mark.profile_gate
def test_each_required_field_is_checked(clerk_calls):
    for bad in ({"company_name": "  "}, {"first_name": ""}, {"last_name": " "}, {"phone": "98765"}, {"phone": "+0123"},
                {"position": "ceo"}, {"position": "other"}, {"position": "other", "position_other": "  "}):
        assert _post({**GOOD, **bad}).status_code == 422, bad
    assert not clerk_calls
    assert _post({**GOOD, "position": "other", "position_other": "Partner"}).status_code == 200


@pytest.mark.profile_gate
def test_a_repeat_submit_makes_one_company(clerk_calls):
    first, second = _post(GOOD), _post(GOOD)
    assert first.status_code == second.status_code == 200
    assert first.json()["org_id"] == second.json()["org_id"] == "org_new1" and len(clerk_calls) == 1


@pytest.mark.profile_gate
def test_an_employee_email_cannot_make_a_company(clerk_calls):
    access._save_person(ORG, access._new_person("asha@new.test", roles={"runner": True}, status="active"))
    res = _post(GOOD)
    assert (res.status_code, res.json()["detail"]) == (403, "employee_email") and not clerk_calls


@pytest.mark.profile_gate
def test_a_company_without_a_profile_is_refused_by_admin_routes(monkeypatch):
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    admin = _as("boss@acme.test", "admin", "dashboard")
    res = client.get("/api/v1/people", headers=admin)
    assert (res.status_code, res.json()["detail"]) == (403, "profile_incomplete")
    me = client.get("/api/v1/me", headers=admin)
    assert me.status_code == 200 and me.json()["profile_complete"] is False


@pytest.mark.profile_gate
def test_an_existing_company_saves_its_profile_without_a_new_company(monkeypatch, clerk_calls):
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    admin = _as("boss@acme.test", "admin", "dashboard")
    res = _post(GOOD, headers=admin)
    assert res.status_code == 200 and res.json()["org_id"] == ORG and not clerk_calls
    me = client.get("/api/v1/me", headers=admin).json()
    assert me["profile_complete"] is True and me["workspace_name"] == "Acme CA"
    assert client.get("/api/v1/people", headers=admin).status_code == 200


@pytest.mark.profile_gate
def test_the_admin_gets_a_person_record_with_run_and_build_everywhere(clerk_calls):
    org = _post(GOOD).json()["org_id"]
    row = access.get_person(org, "asha@new.test")
    assert row["org_admin"] is True and row["roles"] == {"builder": True, "runner": True} and row["status"] == "active"
    from app.api.skillpack_storage import save_known_group
    save_known_group({"slug": org, "group_id": "g-later", "group_name": "Later", "status": "approved"})
    assert "run" in access.groups_for_email(org, "asha@new.test")["g-later"]
