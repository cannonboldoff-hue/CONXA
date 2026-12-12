"""One email is an admin or an employee, never both; the app finds a person's company by their verified email (B.17)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_delete, db_set
from app.main import app
from app.services import access
from app.services.saas import upsert_billing

from tests.test_access_approvals import ADMIN, ADMIN_EMAIL, EVE, ORG, RIA, SLUG, STUDIO, _as, _claims

client = TestClient(app)


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    upsert_billing(ORG, {"plan": "starter"})


def _roster(email: str, *, admin: bool = False, status: str = "active", org: str = ORG) -> None:
    access._save_person(org, access._new_person(email, roles={"runner": True}, status=status, org_admin=admin))


def test_an_employee_email_is_refused_on_the_dashboard_and_allowed_in_the_app():
    _roster(RIA)
    res = client.get("/api/v1/me", headers=_as(RIA, "member", "dashboard"))
    assert (res.status_code, res.json()["detail"]) == (403, "employee_email")
    assert client.get("/api/v1/me", headers=_as(RIA, "member", "studio")).status_code == 200


def test_an_admin_email_is_allowed_in_both():
    _roster(ADMIN_EMAIL, admin=True)
    assert client.get("/api/v1/me", headers=ADMIN).status_code == 200
    assert client.get("/api/v1/me", headers=_as(ADMIN_EMAIL, "admin", "studio")).status_code == 200


def test_an_unknown_email_may_use_the_website_and_is_refused_in_the_app():
    assert client.get("/api/v1/me", headers=_as(EVE, "member", "dashboard")).status_code == 200
    res = client.post("/api/v1/computer-sign-in", json={"install_id": "m1"}, headers=_as(EVE))
    assert (res.status_code, res.json()["detail"]) == (403, "not_invited")


def test_inviting_an_admins_email_is_refused():
    _roster("other.boss@elsewhere.test", admin=True, org="org_other")
    body = {"email": "other.boss@elsewhere.test", "first_name": "O", "last_name": "B", "run_groups": [], "build_groups": []}
    res = client.post("/api/v1/people", json=body, headers=ADMIN)
    assert (res.status_code, res.json()["detail"]) == (409, "email_is_admin")
    res = client.post("/api/v1/people", json={**body, "email": ADMIN_EMAIL}, headers=ADMIN)
    assert (res.status_code, res.json()["detail"]) == (409, "email_is_admin")


def test_a_removed_employee_can_then_use_the_website():
    _roster(ADMIN_EMAIL, admin=True)
    _roster(RIA)
    assert client.get("/api/v1/me", headers=_as(RIA, "member", "dashboard")).status_code == 403
    assert client.post(f"/api/v1/people/{RIA}/revoke", headers=ADMIN).status_code == 200
    assert client.get("/api/v1/me", headers=_as(RIA, "member", "dashboard")).status_code != 403


def test_a_run_only_person_whose_token_has_no_company_finds_it_by_email(monkeypatch):
    _roster(RIA)

    def no_org(token: str) -> dict:
        email, _role, _kind = token.split("|")
        return {"sub": "u_ria", "email": email, "client_id": STUDIO}

    monkeypatch.setattr("app.api.security.verify_clerk_jwt", no_org)
    res = client.post("/api/v1/computer-sign-in", json={"install_id": "m1"}, headers=_as(RIA))
    assert res.status_code == 200, res.text
    assert res.json()["workspace_id"] == SLUG


def test_an_admin_who_is_also_on_another_roster_keeps_the_dashboard():
    _roster(ADMIN_EMAIL, admin=True)
    _roster(ADMIN_EMAIL, org="org_b")
    assert client.get("/api/v1/me", headers=ADMIN).status_code == 200


def test_the_index_is_built_once_from_existing_rosters():
    from app.services import saas

    saas.upsert_billing("org_old", {"plan": "starter"})
    from app.services.saas import ensure_principal, Principal
    ensure_principal(Principal(user_id="u", workspace_id="org_old", workspace_slug="org-old", workspace_name="Old", auth_provider="clerk"))
    db_set(f"org_people__org_old", "old@x.test", {**access._new_person("old@x.test", roles={"runner": True}, status="active"), "workspace_id": "org_old"})
    db_delete("person_email_index", "_built")
    assert access.is_employee_email("old@x.test")


def test_an_admin_entry_clerk_no_longer_backs_does_not_block_an_invite(monkeypatch):
    _roster("gone.boss@elsewhere.test", admin=True, org="org_gone")
    monkeypatch.setattr(settings, "clerk_secret_key", "sk_test")
    monkeypatch.setattr("app.services.clerk_api.admin_org_ids", lambda email: set())
    body = {"email": "gone.boss@elsewhere.test", "first_name": "G", "last_name": "B", "run_groups": [], "build_groups": [], "admin": True}
    res = client.post("/api/v1/people", json=body, headers=ADMIN)
    assert res.json().get("detail") != "email_is_admin"
    monkeypatch.setattr("app.services.clerk_api.admin_org_ids", lambda email: None)
    _roster("still.boss@elsewhere.test", admin=True, org="org_still")
    res = client.post("/api/v1/people", json={**body, "email": "still.boss@elsewhere.test"}, headers=ADMIN)
    assert (res.status_code, res.json()["detail"]) == (409, "email_is_admin")
