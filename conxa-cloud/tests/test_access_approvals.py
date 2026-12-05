"""People, group permissions, admin-only-in-dashboard, approvals, safe group delete and
per-person agent sign-in, driven through the real routes with a faked Clerk token."""

from __future__ import annotations

import base64

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_get

from app.main import app
from app.services import access
from app.services.saas import Principal, upsert_billing

client = TestClient(app)

ORG = "org_acme"
SLUG = "org_acme"
STUDIO = settings.clerk_studio_client_ids.split(",")[0]
EXECUTE = settings.clerk_execute_client_ids.split(",")[0]
SALES = "11111111-1111-1111-1111-111111111111"
HR = "22222222-2222-2222-2222-222222222222"

ADMIN_EMAIL = "boss@acme.test"
SAM = "sam@acme.test"      # builder, Sales only
RIA = "ria@acme.test"      # runs Sales
EVE = "eve@acme.test"      # nothing


def _claims(token: str) -> dict:
    """Token "<email>|<role>|<app>" stands for a verified Clerk token."""
    email, role, kind = token.split("|")
    claims = {"sub": "u_" + email.split("@")[0], "org_id": ORG, "org_role": f"org:{role}", "email": email}
    if kind == "studio":
        claims["client_id"] = STUDIO
    elif kind == "execute":
        claims["client_id"] = EXECUTE
    return claims


def _as(email: str, role: str = "member", kind: str = "studio") -> dict:
    return {"Authorization": f"Bearer {email}|{role}|{kind}"}


ADMIN = _as(ADMIN_EMAIL, "admin", "dashboard")
BUILDER = _as(SAM)


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    upsert_billing(ORG, {"plan": "starter"})


def _invite(email: str, roles: dict, groups: dict | None = None):
    return client.post("/api/v1/people", json={"email": email, "roles": roles, "groups": groups or {}}, headers=ADMIN)


def _setup_people():
    assert _invite(SAM, {"builder": True}, {SALES: ["view", "create", "edit", "submit"]}).status_code == 200
    assert _invite(RIA, {"agent": True, "execute": True}, {SALES: ["run"]}).status_code == 200


def _put_group(gid: str, name: str, headers=BUILDER):
    return client.put(f"/api/v1/workflows/v2/groups/{gid}", json={"group_name": name}, headers=headers)


def _publish(skill: str, version: str, group: str, headers=BUILDER, marker: str = "a", workflow_id: str = ""):
    body = {
        "skill_slug": skill, "group_id": group, "skill_pack_version": version, "release_notes": "notes",
        "workflow_id": workflow_id or skill,
        "files": [{"path": "execution.json", "content_base64": base64.b64encode(marker.encode()).decode()}],
    }
    return client.post("/api/v1/workflows/v2/skill-packs/upload", json=body, headers=headers)


def _approve_group(gid: str):
    return client.post(f"/api/v1/approvals/groups/{gid}", json={"decision": "approve"}, headers=ADMIN)


def _release(skill: str, version: str, headers=ADMIN):
    return client.post(f"/api/v1/workflows/v2/releases/{version}/release?skill_slug={skill}", headers=headers)


def _live_skill():
    _setup_people()
    assert _put_group(SALES, "Sales").status_code == 200
    assert _publish("quote", "1.0.0", SALES).status_code == 200
    assert _approve_group(SALES).status_code == 200
    assert _release("quote", "1.0.0").status_code == 200


def _delta(token: str, install: str = "m1"):
    return client.get(
        f"/api/v1/skill-packs/{SLUG}/delta", headers={"Authorization": f"Bearer {token}", "X-Conxa-Install": install}
    )


def _sync_token() -> str:
    return db_get("sync_tokens", SLUG)["token"]


# ── admin is the dashboard only ─────────────────────────────────────────────


@pytest.mark.parametrize("kind", ["studio", "execute"])
def test_desktop_app_token_is_never_admin_even_for_an_org_admin(kind):
    headers = _as(ADMIN_EMAIL, "admin", kind)
    for method, path in (("get", "/api/v1/people"), ("get", "/api/v1/approvals")):
        res = getattr(client, method)(path, headers=headers)
        assert res.status_code == 403, (path, res.text)
        assert res.json()["detail"] == "admin_role_required"
    assert client.get("/api/v1/people", headers=ADMIN).status_code == 200


def test_org_member_in_dashboard_is_not_admin():
    assert client.get("/api/v1/people", headers=_as(EVE, "member", "dashboard")).status_code == 403


# ── seats and licences ──────────────────────────────────────────────────────


@pytest.mark.parametrize("seats,licences", [(1, 10), (5, 50), (10, 100), (20, 200)])
def test_execute_licences_are_ten_per_builder_seat(seats, licences):
    upsert_billing(ORG, {"plan": "pro", "entitlement_overrides": {"seats": seats}})
    assert access.limits_for(ORG)["execute_seats"] == licences


def test_trial_is_one_builder_and_one_execute_licence():
    upsert_billing(ORG, {"plan": "free"})
    assert _invite(SAM, {"builder": True}).status_code == 200
    assert _invite(EVE, {"builder": True}).json()["detail"] == "seat_limit_exceeded"
    assert _invite(RIA, {"execute": True}).status_code == 200
    assert _invite(EVE, {"execute": True}).json()["detail"] == "execute_seat_limit_exceeded"


def test_builders_use_execute_without_a_licence_and_revoke_frees_the_seat():
    upsert_billing(ORG, {"plan": "free"})
    _invite(SAM, {"builder": True, "execute": True})
    assert access.execute_license_count(ORG) == 0
    assert client.post(f"/api/v1/people/{SAM}/revoke", headers=ADMIN).status_code == 200
    assert access.builder_count(ORG) == 0
    assert _invite(EVE, {"builder": True}).status_code == 200


def test_reassign_moves_the_seat_and_the_group_permissions():
    _setup_people()
    res = client.post(f"/api/v1/people/{SAM}/reassign", json={"to_email": EVE}, headers=ADMIN)
    assert res.status_code == 200, res.text
    assert access.get_person(ORG, SAM)["status"] == "revoked"
    assert "submit" in access.groups_for_email(ORG, EVE)[SALES]


def test_me_answers_both_the_studio_and_the_dashboard():
    _setup_people()
    me = client.get("/api/v1/me", headers=BUILDER).json()
    assert me["roles"]["builder"] is True and me["is_admin"] is False
    assert me["status"] == "active" and "user" in me and "workspace" in me


def test_revoked_person_is_refused_on_every_request():
    _setup_people()
    assert client.get("/api/v1/me", headers=BUILDER).status_code == 200
    client.post(f"/api/v1/people/{SAM}/revoke", headers=ADMIN)
    res = client.get("/api/v1/me", headers=BUILDER)
    assert res.status_code == 401 and res.json()["detail"] == "account_revoked"
    assert _publish("quote", "1.0.0", SALES).status_code == 401


# ── group isolation ─────────────────────────────────────────────────────────


def test_builder_sees_and_publishes_only_into_assigned_groups():
    _setup_people()
    _put_group(SALES, "Sales")
    assert _put_group(HR, "HR", headers=ADMIN).status_code == 200
    shown = client.get("/api/v1/workflows/v2/groups", headers=BUILDER).json()["groups"]
    assert [g["group_id"] for g in shown] == [SALES]
    res = _publish("payroll", "1.0.0", HR)
    assert res.status_code == 403 and res.json()["detail"] == "group_permission_denied"


def test_person_without_a_builder_seat_cannot_publish_or_create_groups():
    _setup_people()
    for headers in (_as(EVE), _as(RIA)):
        assert _put_group(HR, "HR", headers=headers).json()["detail"] == "builder_seat_required"
        assert _publish("x", "1.0.0", SALES, headers=headers).json()["detail"] == "builder_seat_required"


def test_two_workflows_cannot_share_a_skill_name():
    _setup_people()
    _put_group(SALES, "Sales")
    assert _publish("quote", "1.0.0", SALES, workflow_id="wf_a").status_code == 200
    res = _publish("quote", "1.1.0", SALES, workflow_id="wf_b", marker="b")
    assert res.status_code == 409 and res.json()["detail"] == "skill_slug_taken"


# ── approvals ───────────────────────────────────────────────────────────────


def test_nothing_reaches_machines_before_both_approvals():
    _setup_people()
    _put_group(SALES, "Sales")
    _publish("quote", "1.0.0", SALES)
    queue = client.get("/api/v1/approvals", headers=ADMIN).json()
    assert [g["group_id"] for g in queue["groups"]] == [SALES]
    assert [v["skill_slug"] for v in queue["versions"]] == ["quote"]
    assert _release("quote", "1.0.0").json()["detail"] == "group_not_approved"
    _approve_group(SALES)
    assert _release("quote", "1.0.0", headers=BUILDER).status_code == 403  # a Builder cannot approve
    assert _release("quote", "1.0.0").status_code == 200


def test_a_rejected_revision_leaves_the_live_version_and_tells_the_builder_why():
    _live_skill()
    _publish("quote", "1.1.0", SALES, marker="b")
    res = client.post(
        "/api/v1/workflows/v2/releases/1.1.0/reject?skill_slug=quote", json={"reason": "wrong total"}, headers=ADMIN
    )
    assert res.status_code == 200, res.text
    mine = client.get("/api/v1/me/submissions", headers=BUILDER).json()["workflows"]["quote"]
    assert mine["latest_status"] == "rejected" and mine["reason"] == "wrong total"
    assert mine["live_version"] == "1.0.0"


def test_renaming_an_approved_group_waits_for_the_admin():
    _live_skill()
    renamed = _put_group(SALES, "Revenue").json()
    assert (renamed["group_name"], renamed["pending_name"], renamed["status"]) == ("Sales", "Revenue", "approved")
    assert _approve_group(SALES).json()["group_name"] == "Revenue"


# ── group deletion ──────────────────────────────────────────────────────────


def _impact():
    return client.get(f"/api/v1/groups/{SALES}/delete-impact", headers=ADMIN).json()


def _delete(name: str, state_hash: str):
    return client.request(
        "DELETE", f"/api/v1/groups/{SALES}", json={"confirm_name": name, "state_hash": state_hash}, headers=ADMIN
    )


def test_delete_needs_the_exact_name_and_a_fresh_preview_then_restores():
    _live_skill()
    impact = _impact()
    assert impact["released_count"] == 1 and {p["email"] for p in impact["people"]} == {SAM, RIA}
    assert _delete("sales", impact["state_hash"]).json()["detail"] == "confirm_name_mismatch"
    _publish("quote", "1.1.0", SALES, marker="b")
    assert _delete("Sales", impact["state_hash"]).json()["detail"] == "impact_changed"

    assert _delete("Sales", _impact()["state_hash"]).status_code == 200
    assert _publish("quote", "1.2.0", SALES, marker="c").json()["detail"] == "group_deleted"
    assert _put_group(SALES, "Sales").json()["detail"] == "group_deleted"  # Studio cannot bring it back
    assert db_get("skillpack_known_skills", f"{SLUG}:quote")["archived"] is True

    assert client.post(f"/api/v1/groups/{SALES}/restore", headers=ADMIN).status_code == 200
    assert db_get("skillpack_known_skills", f"{SLUG}:quote")["archived"] is False


def test_default_group_cannot_be_deleted():
    res = client.get("/api/v1/groups/_default/delete-impact", headers=ADMIN)
    assert res.status_code == 409 and res.json()["detail"] == "group_protected"


# ── external agent sign-in ──────────────────────────────────────────────────


def _sign_in_machine(person: str, install: str = "m1") -> str:
    started = client.post(
        "/api/v1/agent-auth/start",
        json={"slug": SLUG, "sync_token": _sync_token(), "install_id": install, "device_name": "Laptop"},
    ).json()
    waiting = client.post("/api/v1/agent-auth/token", json={"device_code": started["device_code"]})
    assert waiting.json() == {"status": "pending"}
    approved = client.post(
        "/api/v1/agent-auth/approve", json={"user_code": started["user_code"]}, headers=_as(person, kind="dashboard")
    )
    assert approved.status_code == 200, approved.text
    token = client.post("/api/v1/agent-auth/token", json={"device_code": started["device_code"]}).json()["token"]
    again = client.post("/api/v1/agent-auth/token", json={"device_code": started["device_code"]})
    assert again.status_code == 410  # a code works once
    return token


def test_signed_in_machine_gets_only_the_groups_that_person_may_run():
    _live_skill()
    access.save_settings(ORG, {"require_agent_sign_in": True})
    shared = _delta(_sync_token(), "m0").json()
    assert shared == {"skills": [], "sign_in_required": True}

    token = _sign_in_machine(RIA)
    assert [s["name"] for s in _delta(token).json()["skills"]] == ["quote"]
    assert access.execute_license_count(ORG) == 1  # signing a machine in takes no licence

    access.set_group_access(ORG, SALES, {SAM: ["view"]})
    assert _delta(token, "m2").json()["skills"] == []


def test_revoking_a_person_empties_their_machine():
    _live_skill()
    token = _sign_in_machine(RIA)
    client.post(f"/api/v1/people/{RIA}/revoke", headers=ADMIN)
    res = _delta(token, "m3")
    assert res.status_code == 200 and res.json()["skills"] == []


def test_a_person_with_no_groups_cannot_connect_a_machine():
    _live_skill()
    _invite(EVE, {"agent": True})
    started = client.post(
        "/api/v1/agent-auth/start", json={"slug": SLUG, "sync_token": _sync_token(), "install_id": "m9"}
    ).json()
    res = client.post(
        "/api/v1/agent-auth/approve", json={"user_code": started["user_code"]}, headers=_as(EVE, kind="dashboard")
    )
    assert res.status_code == 403 and res.json()["detail"] == "agent_no_groups"


def test_start_rejects_a_wrong_installer_token():
    _live_skill()
    res = client.post("/api/v1/agent-auth/start", json={"slug": SLUG, "sync_token": "nope", "install_id": "m1"})
    assert res.status_code == 401


# ── migration ───────────────────────────────────────────────────────────────


def test_migration_seeds_existing_grants_once_and_keeps_sign_in_off_for_existing_workspaces():
    from app.api.skillpack_storage import record_known_group
    from app.services.entitlements import create_execute_grant

    record_known_group(SLUG, SALES, "Sales")
    admin = Principal(user_id="u_boss", workspace_id=ORG, workspace_slug=SLUG, workspace_name="Acme",
                      role="admin", email=ADMIN_EMAIL, auth_provider="clerk")
    create_execute_grant(admin, RIA)
    access.ensure_migrated(ORG)
    assert access.groups_for_email(ORG, RIA)[SALES] == ["run"]
    assert access.get_settings(ORG)["require_agent_sign_in"] is False
    first = access.get_settings(ORG)["migrated_at"]
    access.ensure_migrated(ORG)
    assert access.get_settings(ORG)["migrated_at"] == first


def test_run_analytics_and_the_audit_log_are_for_the_admin_only():
    upsert_billing(ORG, {"plan": "pro"})
    for path in ("/api/v1/tracking/dashboard", "/api/v1/tracking/activity", "/api/v1/audit-events"):
        member = client.get(path, headers=_as(SAM, kind="dashboard"))
        assert member.status_code == 403, (path, member.text)
        assert client.get(path, headers=ADMIN).status_code == 200, path


def test_agent_sign_in_codes_are_capped_per_company(monkeypatch):
    from app.services import agent_auth

    _live_skill()
    monkeypatch.setattr(agent_auth, "MAX_STARTS_PER_WINDOW", 2)
    body = {"slug": SLUG, "sync_token": _sync_token(), "install_id": "m"}
    for _ in range(2):
        assert client.post("/api/v1/agent-auth/start", json=body).status_code == 200
    assert client.post("/api/v1/agent-auth/start", json=body).status_code == 429


def test_an_org_admin_can_run_a_new_group_and_access_changes_are_audited():
    upsert_billing(ORG, {"plan": "pro"})
    _setup_people()
    assert _put_group(SALES, "Sales").status_code == 200
    assert client.get("/api/v1/me", headers=_as(ADMIN_EMAIL, "admin", "studio")).status_code == 200
    assert set(access.groups_for_email(ORG, ADMIN_EMAIL)[SALES]) == set(access.PERMS)
    res = client.put(f"/api/v1/groups/{SALES}/access", json={"members": {SAM: ["run"]}}, headers=ADMIN)
    assert res.status_code == 200, res.text
    events = client.get("/api/v1/audit-events", headers=ADMIN).json()["audit_events"]
    assert any(e["action"] == "group_access_change" and e["actor"] for e in events)



# ── Conxa signs this computer in as the person ──────────────────────────────


def _computer_sign_in(person: str, install: str = "pc1"):
    return client.post(
        "/api/v1/computer-sign-in", json={"install_id": install, "device_name": "Laptop"}, headers=_as(person)
    )


def test_signing_in_to_conxa_gives_this_computer_the_persons_workflows():
    _live_skill()
    res = _computer_sign_in(RIA)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["workspace_id"] == SLUG and body["email"] == RIA
    assert body["sync_endpoint"].endswith(f"/{SLUG}/skill-packs/delta")
    assert body["tracking"]["tracking_token"]
    assert [s["name"] for s in _delta(body["token"]).json()["skills"]] == ["quote"]


def test_a_person_with_no_run_permission_gets_an_empty_computer():
    _live_skill()
    token = _computer_sign_in(SAM).json()["token"]  # builds in Sales, may not run it
    assert _delta(token).json()["skills"] == []


def test_someone_not_on_the_roster_cannot_sign_a_computer_in():
    assert _computer_sign_in("stranger@acme.test").status_code == 403


def test_signing_in_again_on_the_same_computer_replaces_its_token_and_revoke_empties_it():
    _live_skill()
    first = _computer_sign_in(RIA).json()["token"]
    second = _computer_sign_in(RIA).json()["token"]
    assert _delta(first, "a").status_code == 401
    client.post(f"/api/v1/people/{RIA}/revoke", headers=ADMIN)
    assert _computer_sign_in(RIA).status_code == 401  # a revoked person is refused everywhere
    assert _delta(second, "b").json() == {"skills": [], "sign_in_required": False}
