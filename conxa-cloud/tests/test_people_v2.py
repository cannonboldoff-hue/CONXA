"""People and group access: names, two group lists, the admin's own row (T6)."""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from conxa_core.db import db_set
from conxa_core.config import settings
from app.main import app
from app.services import access, clerk_api, mailer, saas
from app.services.saas import upsert_billing

from tests.test_access_approvals import (
    ADMIN, ADMIN_EMAIL, BUILDER, EVE, HR, ORG, RIA, SALES, SAM, SLUG, _as, _claims, _delta, _make_group, _publish, _release,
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
    _make_group(SALES, "Sales")
    _make_group(HR, "HR")


def _post(email=EVE, run=(), build=(), text="sentence", first="Eve", last="Stone"):
    return client.post("/api/v1/people", headers=ADMIN, json={
        "email": email, "first_name": first, "last_name": last, "run_groups": list(run), "build_groups": list(build), "confirm_text": text})


def _person(email):
    return next(p for p in client.get("/api/v1/people", headers=ADMIN).json()["people"] if p["email"] == email)


def test_inviting_needs_a_name_an_email_and_at_least_one_group():
    assert _post().json()["detail"] == "role_required"
    assert _post(first=" ").status_code in (400, 422)
    assert client.post("/api/v1/people", headers=ADMIN, json={"email": EVE, "run_groups": [SALES]}).status_code == 422
    res = _post(run=["nope"])
    assert (res.status_code, res.json()["detail"]) == (404, "group_not_found")
    assert _post(run=[SALES]).status_code == 200


def test_build_adds_the_group_to_run():
    assert _post(build=[SALES]).status_code == 200
    p = _person(EVE)
    assert p["run_groups"] == [SALES] and p["build_groups"] == [SALES]
    assert client.get("/api/v1/me", headers=_as(EVE)).json()["can_build"] is True


def test_build_none_hides_the_builder_and_the_cloud_refuses_builder_calls():
    assert _post(run=[SALES]).status_code == 200
    assert client.get("/api/v1/me", headers=_as(EVE)).json()["can_build"] is False
    assert client.get("/api/v1/workflows/name-check?name=x", headers=_as(EVE)).status_code == 403
    assert _publish("quote", "1.0.0", SALES, headers=_as(EVE)).status_code == 403


def test_an_email_already_on_the_roster_is_refused():
    assert _post(run=[SALES]).status_code == 200
    res = _post(run=[SALES])
    assert (res.status_code, res.json()["detail"]) == (409, "email_exists")


def test_an_admins_email_is_refused():
    res = _post(email=ADMIN_EMAIL, run=[SALES])
    assert (res.status_code, res.json()["detail"]) == (409, "email_is_admin")


def test_an_added_person_is_emailed_a_one_time_link_that_dies_when_they_are_removed(monkeypatch):
    sent, dead = [], []
    monkeypatch.setattr(clerk_api, "find_user_id", lambda email: "u_x")   # already has a login
    monkeypatch.setattr(clerk_api, "create_sign_in_token", lambda user, secs: {"id": "tok_9", "token": "t0ken"})
    monkeypatch.setattr(clerk_api, "revoke_sign_in_token", lambda token_id: dead.append(token_id) or True)
    monkeypatch.setattr(mailer, "_send", lambda to, subject, text: sent.append(text) or True)
    res = _post(run=[SALES])
    assert res.status_code == 200 and res.json()["invite_sent"] is True
    assert "/welcome#ticket=t0ken&u=u_x" in sent[0] and "org=" not in sent[0]
    assert client.post(f"/api/v1/people/{EVE}/revoke", headers=ADMIN, json={}).status_code == 200
    assert dead == ["tok_9"]


def _audit(action):
    return [e for e in saas.audit_month(ORG, time.strftime("%Y-%m", time.gmtime())) if e.get("action") == action]


def test_the_confirm_sentence_is_kept_in_the_audit():
    _post(run=[SALES], text="Invite Eve to run Sales.")
    assert _audit("person_invite")[-1]["metadata"]["reason"] == "Invite Eve to run Sales."


def test_changing_access_replaces_both_lists():
    _post(build=[SALES])
    res = client.patch(f"/api/v1/people/{EVE}", headers=ADMIN, json={"run_groups": [HR], "build_groups": [], "confirm_text": "move"})
    assert res.status_code == 200 and res.json()["run_groups"] == [HR] and res.json()["build_groups"] == []
    assert access.get_person(ORG, EVE)["roles"] == {"builder": False, "runner": True}
    assert _audit("person_update")[-1]["metadata"]["reason"] == "move"


def test_group_sidebar_roles():
    _post(run=[SALES])
    put = lambda role: client.put(f"/api/v1/groups/{SALES}/access/{EVE}", headers=ADMIN, json={"role": role, "confirm_text": "s"})  # noqa: E731
    assert put("build").json()["members"][0]["role"] == "build"
    assert put("run").json()["members"][0]["role"] == "run"     # build off keeps run
    assert access.get_person(ORG, EVE)["roles"]["builder"] is False
    assert put("none").json()["members"] == []
    assert {"email": EVE, "role": "none", "reason": "s"} in [e["metadata"] for e in _audit("group_access_change")]
    assert client.put(f"/api/v1/groups/{SALES}/access/ghost@acme.test", headers=ADMIN, json={"role": "run"}).json()["detail"] == "person_not_found"


def test_remove_drops_only_that_groups_workflows_from_the_sync_answer():
    _post(email=SAM, build=[SALES, HR], first="Sam")
    _post(run=[SALES, HR])
    for skill, group in (("quote", SALES), ("hire", HR)):
        assert _publish(skill, "1.0.0", group).status_code == 200
        assert _release(skill, "1.0.0").status_code == 200
    token = client.post("/api/v1/computer-sign-in", json={"install_id": "m1"}, headers=_as(EVE)).json()["token"]
    assert {s["name"] for s in _delta(token).json()["skills"]} == {"quote", "hire"}
    client.put(f"/api/v1/groups/{HR}/access/{EVE}", headers=ADMIN, json={"role": "none"})
    assert {s["name"] for s in _delta(token, "m2").json()["skills"]} == {"quote"}


def test_an_app_token_cannot_change_access():
    _post(run=[SALES])
    res = client.put(f"/api/v1/groups/{SALES}/access/{EVE}", headers=_as(ADMIN_EMAIL, "admin", "studio"), json={"role": "build"})
    assert res.status_code == 403


def test_the_group_list_carries_names_and_last_run():
    _post(email=RIA, run=[SALES], first="Ria", last="Rao")
    client.get("/api/v1/me", headers=_as(RIA))
    _publish("quote", "1.0.0", SALES, headers=_as(ADMIN_EMAIL, "admin", "dashboard"))
    saas.record_audit(ORG, "run_started", resource_type="run", user_id="u_ria", metadata={"skill": "quote"})
    m = client.get(f"/api/v1/groups/{SALES}/access", headers=ADMIN).json()["members"]
    assert m[0]["name"] == "Ria Rao" and m[0]["role"] == "run"


def test_people_list_filters_by_status_and_shows_last_seen():
    _post(run=[SALES])
    _post(email=RIA, run=[SALES], first="Ria")
    access.get_person(ORG, RIA)
    row = access.get_person(ORG, RIA); row["status"] = "active"; access._save_person(ORG, row)
    db_set("agent_tokens", "t1", {"token_id": "t1", "workspace_id": ORG, "email": RIA, "last_seen": 1700000000.0, "install_id": "m9"})
    assert [p["email"] for p in client.get("/api/v1/people?status=active", headers=ADMIN).json()["people"]] == [ADMIN_EMAIL, RIA]
    assert [p["email"] for p in client.get("/api/v1/people?status=invited", headers=ADMIN).json()["people"]] == [EVE]
    assert _person(RIA)["last_seen"] == 1700000000000


def test_the_admins_own_row_cannot_be_removed_or_have_groups_changed():
    people = client.get("/api/v1/people", headers=ADMIN).json()["people"]
    assert people[0]["email"] == ADMIN_EMAIL and people[0]["is_admin"] is True
    assert set(people[0]["run_groups"]) == {SALES, HR} == set(people[0]["build_groups"])
    assert client.post(f"/api/v1/people/{ADMIN_EMAIL}/revoke", headers=ADMIN, json={}).json()["detail"] in ("cannot_revoke_admin", "cannot_revoke_self")
    r = client.patch(f"/api/v1/people/{ADMIN_EMAIL}", headers=ADMIN, json={"run_groups": [SALES], "build_groups": []})
    assert (r.status_code, r.json()["detail"]) == (409, "cannot_change_admin")
    r = client.put(f"/api/v1/groups/{SALES}/access/{ADMIN_EMAIL}", headers=ADMIN, json={"role": "none"})
    assert (r.status_code, r.json()["detail"]) == (409, "cannot_change_admin")


def test_invites_have_no_seat_limit():
    upsert_billing(ORG, {"plan": "free"})
    for i in range(12):
        assert _post(email=f"p{i}@acme.test", run=[SALES], first=f"P{i}").status_code == 200


def test_revoke_keeps_the_reason():
    _post(run=[SALES])
    client.post(f"/api/v1/people/{EVE}/revoke", headers=ADMIN, json={"confirm_text": "Remove Eve."})
    assert _audit("person_revoke")[-1]["metadata"]["reason"] == "Remove Eve."
    assert EVE not in [p["email"] for p in client.get("/api/v1/people", headers=ADMIN).json()["people"]]
