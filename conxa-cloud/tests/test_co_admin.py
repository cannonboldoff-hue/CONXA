"""Co-admin: invite as admin, promote, demote, and the guards around them."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from app.main import app
from app.services import access, clerk_api, mailer
from app.services.saas import upsert_billing

from tests.test_access_approvals import ADMIN, ADMIN_EMAIL, EVE, HR, ORG, RIA, SALES, _as, _claims, _make_group

client = TestClient(app)
CO_EMAIL = "co@acme.test"
CO = _as(CO_EMAIL, "admin", "dashboard")   # what Clerk's token says once the role is changed


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    upsert_billing(ORG, {"plan": "starter"})
    _make_group(SALES, "Sales")
    _make_group(HR, "HR")
    calls: list[tuple] = []
    monkeypatch.setattr(clerk_api, "set_org_role", lambda org, user, role: calls.append((org, user, role)) or True)
    monkeypatch.setattr(clerk_api, "revoke_sessions", lambda user: calls.append(("sessions", user)) or True)
    monkeypatch.setattr(clerk_api, "revoke_org_invitation", lambda org, inv: calls.append(("revoke_invite", inv)) or True)
    monkeypatch.setattr(clerk_api, "find_user_id", lambda email: None)
    monkeypatch.setattr(clerk_api, "remove_org_member", lambda org, user: True)
    sent: list[tuple] = []
    monkeypatch.setattr(clerk_api, "create_user", lambda email, first, last: "u_" + email.split("@")[0])
    monkeypatch.setattr(clerk_api, "create_sign_in_token", lambda user, secs: {"id": "tok_1", "token": "t0ken"})
    monkeypatch.setattr(clerk_api, "revoke_sign_in_token", lambda token_id: calls.append(("revoke_link", token_id)) or True)
    sent: list[tuple] = []
    monkeypatch.setattr(mailer, "_send", lambda to, subject, text: sent.append((to, text)) or True)
    client.get("/api/v1/people", headers=ADMIN)   # the creator's own row exists from sign-up; this seats it
    return {"calls": calls, "sent": sent}


@pytest.fixture
def seen(_env):
    return _env


def _invite(email=CO_EMAIL, admin=True, **extra):
    return client.post("/api/v1/people", headers=ADMIN, json={
        "email": email, "first_name": "Co", "last_name": "Admin", "admin": admin, **extra})


def _join(email):
    row = access.get_person(ORG, email)
    row.update(status="active", user_id="u_" + email.split("@")[0])
    access._save_person(ORG, row)


def _person(email):
    return next(p for p in client.get("/api/v1/people", headers=ADMIN).json()["people"] if p["email"] == email)


def test_invite_as_admin_needs_no_groups_and_asks_clerk_for_the_admin_role(seen):
    res = _invite()
    assert res.status_code == 200 and res.json()["is_admin"] is True
    (to, text), = seen["sent"]
    assert to == CO_EMAIL and "/welcome#ticket=t0ken" in text and "org=" in text
    assert (ORG, "u_co", "org:admin") in seen["calls"]
    assert access.is_admin_email(CO_EMAIL)


def test_an_invited_employee_email_cannot_be_invited_as_admin_by_the_invite_form():
    client.post("/api/v1/people", headers=ADMIN, json={
        "email": EVE, "first_name": "Eve", "last_name": "S", "run_groups": [SALES]})
    res = _invite(email=EVE)
    assert (res.status_code, res.json()["detail"]) == (409, "email_exists")


def test_promote_a_joined_person(seen):
    client.post("/api/v1/people", headers=ADMIN, json={"email": RIA, "first_name": "Ria", "last_name": "R", "run_groups": [SALES]})
    _join(RIA)
    res = client.post(f"/api/v1/people/{RIA}/make-admin", headers=ADMIN, json={"confirm_text": "Make Ria an admin."})
    assert res.status_code == 200 and res.json()["is_admin"] is True
    assert (ORG, "u_ria", "org:admin") in seen["calls"]
    assert access.is_admin_email(RIA) and not access.is_employee_email(RIA)


def test_promote_refuses_someone_who_has_not_joined_or_is_already_admin():
    client.post("/api/v1/people", headers=ADMIN, json={"email": RIA, "first_name": "Ria", "last_name": "R", "run_groups": [SALES]})
    res = client.post(f"/api/v1/people/{RIA}/make-admin", headers=ADMIN, json={})
    assert (res.status_code, res.json()["detail"]) == (409, "person_not_joined")
    _invite()
    _join(CO_EMAIL)
    res = client.post(f"/api/v1/people/{CO_EMAIL}/make-admin", headers=ADMIN, json={})
    assert (res.status_code, res.json()["detail"]) == (409, "already_admin")


def test_promote_refuses_someone_who_belongs_to_another_company():
    client.post("/api/v1/people", headers=ADMIN, json={"email": RIA, "first_name": "Ria", "last_name": "R", "run_groups": [SALES]})
    _join(RIA)
    access._index("org_other", RIA, admin=False, live=True)
    res = client.post(f"/api/v1/people/{RIA}/make-admin", headers=ADMIN, json={})
    assert (res.status_code, res.json()["detail"]) == (409, "in_other_company")


def test_promote_changes_nothing_when_clerk_fails(monkeypatch):
    client.post("/api/v1/people", headers=ADMIN, json={"email": RIA, "first_name": "Ria", "last_name": "R", "run_groups": [SALES]})
    _join(RIA)
    monkeypatch.setattr(clerk_api, "set_org_role", lambda *a: False)
    res = client.post(f"/api/v1/people/{RIA}/make-admin", headers=ADMIN, json={})
    assert (res.status_code, res.json()["detail"]) == (503, "clerk_unavailable")
    assert not access.get_person(ORG, RIA).get("org_admin")


def test_a_second_admin_has_every_admin_power():
    _invite()
    _join(CO_EMAIL)
    people = client.get("/api/v1/people", headers=CO)
    assert people.status_code == 200
    assert {p["email"] for p in people.json()["people"] if p["is_admin"]} == {ADMIN_EMAIL, CO_EMAIL}
    assert client.get("/api/v1/me", headers=CO).json()["is_admin"] is True


def test_an_app_token_is_never_admin_even_for_a_co_admin():
    _invite()
    _join(CO_EMAIL)
    assert client.get("/api/v1/me", headers=_as(CO_EMAIL, "admin", "studio")).json()["is_admin"] is False


def test_remove_admin_needs_groups_and_ends_their_sessions(seen):
    _invite()
    _join(CO_EMAIL)
    res = client.post(f"/api/v1/people/{CO_EMAIL}/remove-admin", headers=ADMIN, json={})
    assert (res.status_code, res.json()["detail"]) == (400, "role_required")
    res = client.post(f"/api/v1/people/{CO_EMAIL}/remove-admin", headers=ADMIN, json={"run_groups": [SALES]})
    assert res.status_code == 200 and res.json()["is_admin"] is False and res.json()["run_groups"] == [SALES]
    assert (ORG, "u_co", "org:member") in seen["calls"] and ("sessions", "u_co") in seen["calls"]
    assert access.is_employee_email(CO_EMAIL)
    assert access.get_person(ORG, CO_EMAIL)["org_admin"] is False
    # once Clerk issues the member token, the dashboard turns them away
    assert client.get("/api/v1/people", headers=_as(CO_EMAIL, "member", "dashboard")).status_code == 403


def test_nobody_demotes_themselves_and_the_last_admin_stays():
    _invite()
    _join(CO_EMAIL)
    res = client.post(f"/api/v1/people/{ADMIN_EMAIL}/remove-admin", headers=ADMIN, json={"run_groups": [SALES]})
    assert (res.status_code, res.json()["detail"]) == (409, "cannot_demote_self")
    # the co-admin tries to remove the original admin: allowed, two admins. Then only one is left.
    ok = client.post(f"/api/v1/people/{ADMIN_EMAIL}/remove-admin", headers=CO, json={"run_groups": [SALES]})
    assert ok.status_code == 200
    # the original admin row is now an employee; the co-admin is the last admin and cannot remove themselves or be removed
    res = client.post(f"/api/v1/people/{CO_EMAIL}/remove-admin", headers=CO, json={"run_groups": [SALES]})
    assert (res.status_code, res.json()["detail"]) == (409, "cannot_demote_self")


def test_an_admin_can_remove_another_admin_from_the_company(seen):
    _invite()
    _join(CO_EMAIL)
    res = client.post(f"/api/v1/people/{CO_EMAIL}/revoke", headers=ADMIN, json={})
    assert res.status_code == 200
    assert not access.is_admin_email(CO_EMAIL)
    res = client.post(f"/api/v1/people/{ADMIN_EMAIL}/revoke", headers=ADMIN, json={})
    assert res.json()["detail"] == "cannot_revoke_self"


def test_removing_an_admin_who_never_joined_cancels_the_admin_invitation(seen):
    _invite()
    res = client.post(f"/api/v1/people/{CO_EMAIL}/revoke", headers=ADMIN, json={})
    assert res.status_code == 200
    assert ("revoke_link", "tok_1") in seen["calls"]


def test_demoting_an_admin_who_never_joined_sends_a_member_link(seen, monkeypatch):
    _invite()
    monkeypatch.setattr(clerk_api, "find_user_id", lambda email: "u_co")   # made by the invite
    res = client.post(f"/api/v1/people/{CO_EMAIL}/remove-admin", headers=ADMIN, json={"build_groups": [SALES]})
    assert res.status_code == 200
    assert (ORG, "u_co", "org:member") in seen["calls"] and ("revoke_link", "tok_1") in seen["calls"]
    to, text = seen["sent"][-1]
    assert to == CO_EMAIL and "org=" not in text


def test_an_invited_admin_who_has_not_joined_the_clerk_company_still_lands_in_it(monkeypatch):
    _invite()
    monkeypatch.setattr("app.api.security.verify_clerk_jwt",
                        lambda token: {"sub": "u_co", "email": CO_EMAIL})   # signed in, no company selected
    me = client.get("/api/v1/me", headers=CO).json()
    assert me["is_admin"] is True and me["workspace_id"] == ORG
    assert access.get_person(ORG, CO_EMAIL)["status"] == "active"


def test_an_admin_marked_joined_but_missing_from_clerk_is_still_added(seen, monkeypatch):
    _invite()
    _join(CO_EMAIL)
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", lambda token: {"sub": "u_co", "email": CO_EMAIL})
    assert client.get("/api/v1/me", headers=CO).json()["workspace"]["id"] == ORG
    assert (ORG, "u_co", "org:admin") in seen["calls"]
