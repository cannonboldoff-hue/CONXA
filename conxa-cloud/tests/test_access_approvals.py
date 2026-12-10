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
    """Old shape in, new body out: "create" in a group's perms means build there, any group means at least run."""
    groups = groups or {}
    for gid in groups:
        _make_group(gid, {SALES: "Sales", HR: "HR"}.get(gid, gid))
    first = email.split("@")[0].title()
    body = {"email": email, "first_name": first, "last_name": "Test", "confirm_text": "test",
            "run_groups": list(groups), "build_groups": [g for g, p in groups.items() if "create" in p]}
    return client.post("/api/v1/people", json=body, headers=ADMIN)


def _setup_people():
    assert _invite(SAM, {"builder": True}, {SALES: ["view", "create", "edit", "submit"]}).status_code == 200
    assert _invite(RIA, {"runner": True}, {SALES: ["run"]}).status_code == 200


def _put_group(gid: str, name: str, headers=BUILDER):
    return client.put(f"/api/v1/workflows/v2/groups/{gid}", json={"group_name": name}, headers=headers)


def _make_group(gid: str, name: str):
    """A group the admin made on the website (the app can no longer make one)."""
    import time

    from app.api.skillpack_storage import save_known_group
    from conxa_core.storage.skill_pack_store import get_or_create_skill_pack

    get_or_create_skill_pack(ORG, display_name="Acme")
    save_known_group({"slug": SLUG, "group_id": gid, "group_name": name, "status": "approved", "created_at": time.time()})


def _publish(skill: str, version: str, group: str, headers=BUILDER, marker: str = "a", workflow_id: str = ""):
    body = {
        "skill_slug": skill, "group_id": group, "skill_pack_version": version, "release_notes": "notes",
        "workflow_id": workflow_id or skill,
        "files": [{"path": "execution.json", "content_base64": base64.b64encode(marker.encode()).decode()}],
    }
    return client.post("/api/v1/workflows/v2/skill-packs/upload", json=body, headers=headers)


def _release(skill: str, version: str, headers=ADMIN):
    return client.post(f"/api/v1/workflows/v2/releases/{version}/release?skill_slug={skill}", headers=headers)


def _live_skill():
    _setup_people()
    _make_group(SALES, "Sales")
    assert _publish("quote", "1.0.0", SALES).status_code == 200
    assert _release("quote", "1.0.0").status_code == 200


def _delta(token: str, install: str = "m1"):
    return client.get(
        f"/api/v1/skill-packs/{SLUG}/delta", headers={"Authorization": f"Bearer {token}", "X-Conxa-Install": install}
    )


# ── admin is the dashboard only ─────────────────────────────────────────────


def test_desktop_app_token_is_never_admin_even_for_an_org_admin():
    headers = _as(ADMIN_EMAIL, "admin", "studio")
    for method, path in (("get", "/api/v1/people"), ("get", "/api/v1/approvals")):
        res = getattr(client, method)(path, headers=headers)
        assert res.status_code == 403, (path, res.text)
        assert res.json()["detail"] == "admin_role_required"
    assert client.get("/api/v1/people", headers=ADMIN).status_code == 200


def test_org_member_in_dashboard_is_not_admin():
    assert client.get("/api/v1/people", headers=_as(EVE, "member", "dashboard")).status_code == 403


# ── reassign ────────────────────────────────────────────────────────────────


def test_reassign_moves_the_group_permissions():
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


def test_me_says_which_shell_tabs_a_person_gets():
    _setup_people()
    _invite(EVE, {"builder": True, "runner": True}, {HR: ["view", "run", "create"]})
    sam = client.get("/api/v1/me", headers=BUILDER).json()
    assert (sam["can_chat"], sam["can_build"], sam["build_group_ids"]) == (True, True, sorted([SALES, "_default"]))
    ria = client.get("/api/v1/me", headers=_as(RIA)).json()
    assert (ria["can_chat"], ria["can_build"], ria["build_group_ids"]) == (True, False, [])
    eve = client.get("/api/v1/me", headers=_as(EVE)).json()
    assert eve["can_chat"] and eve["can_build"] and HR in eve["build_group_ids"]
    boss = client.get("/api/v1/me", headers=ADMIN).json()
    assert boss["can_chat"] and boss["can_build"]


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
    _make_group(SALES, "Sales")
    _make_group(HR, "HR")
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
    _make_group(SALES, "Sales")
    assert _publish("quote", "1.0.0", SALES, workflow_id="wf_a").status_code == 200
    res = _publish("quote", "1.1.0", SALES, workflow_id="wf_b", marker="b")
    assert res.status_code == 409 and res.json()["detail"] == "skill_slug_taken"


# ── approvals ───────────────────────────────────────────────────────────────


def test_nothing_reaches_machines_before_the_release():
    _setup_people()
    _make_group(SALES, "Sales")
    _publish("quote", "1.0.0", SALES)
    queue = client.get("/api/v1/approvals", headers=ADMIN).json()
    assert "groups" not in queue and [v["skill_slug"] for v in queue["versions"]] == ["quote"]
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


# ── what a signed-in computer downloads ──────────────────────────────────────────────────


def _sign_in_machine(person: str, install: str = "m1") -> str:
    res = _computer_sign_in(person, install)
    assert res.status_code == 200, res.text
    return res.json()["token"]


def test_signed_in_machine_gets_only_the_groups_that_person_may_run():
    _live_skill()
    token = _sign_in_machine(RIA)
    assert [s["name"] for s in _delta(token).json()["skills"]] == ["quote"]

    access.set_group_access(ORG, SALES, {SAM: ["view"]})
    assert _delta(token, "m2").json()["skills"] == []


def test_a_machine_is_told_the_apps_of_its_own_groups_only():
    _live_skill()
    token = _sign_in_machine(RIA)
    app = {"id": "gst", "name": "GST", "login_url": "https://gst.test/login"}
    other = {"id": "hr", "name": "HR", "login_url": "https://hr.test/login"}
    for gid, apps in ((SALES, [app]), (HR, [other])):
        assert client.put(f"/api/v1/groups/{gid}/apps", json={"apps": apps}, headers=ADMIN).status_code == 200
    assert _delta(token).json()["group_apps"] == {SALES: [{**app, "signup_url": ""}]}


def test_revoking_a_person_empties_their_machine():
    _live_skill()
    token = _sign_in_machine(RIA)
    client.post(f"/api/v1/people/{RIA}/revoke", headers=ADMIN)
    res = _delta(token, "m3")
    assert res.status_code == 200 and res.json()["skills"] == []


# ── migration ───────────────────────────────────────────────────────────────


def test_migration_runs_once():
    from app.api.skillpack_storage import record_known_group

    record_known_group(SLUG, SALES, "Sales")
    access.ensure_migrated(ORG)
    first = access.get_settings(ORG)["migrated_at"]
    access.ensure_migrated(ORG)
    assert access.get_settings(ORG)["migrated_at"] == first


def test_run_analytics_and_the_audit_log_are_for_the_admin_only():
    upsert_billing(ORG, {"plan": "pro"})
    for path in ("/api/v1/tracking/dashboard", "/api/v1/tracking/activity", "/api/v1/audit-events"):
        member = client.get(path, headers=_as(SAM, kind="dashboard"))
        assert member.status_code == 403, (path, member.text)
        assert client.get(path, headers=ADMIN).status_code == 200, path


def test_an_org_admin_can_run_a_new_group_and_access_changes_are_audited():
    upsert_billing(ORG, {"plan": "pro"})
    _setup_people()
    _make_group(SALES, "Sales")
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
    _invite(EVE, {"runner": True}, {HR: ["view", "run"]})
    token = _computer_sign_in(EVE).json()["token"]  # may run HR only, and the skill is in Sales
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
    assert _delta(second, "b").json()["skills"] == []
