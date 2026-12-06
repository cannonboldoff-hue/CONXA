"""A group's app list: shape only, authors add, only the admin removes, nobody sees a group they cannot see."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings

from app.main import app
from app.services import access
from app.services.saas import upsert_billing

client = TestClient(app)
ORG = "org_apps"
ADMIN = {"Authorization": "Bearer boss@x.test|admin|dashboard"}
SAM = {"Authorization": "Bearer sam@x.test|member|studio"}
KIM = {"Authorization": "Bearer kim@x.test|member|studio"}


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
    upsert_billing(ORG, {"plan": "starter"})
    from app.api.skillpack_storage import save_known_group
    save_known_group({"slug": "org_apps", "group_id": "gx", "group_name": "X", "status": "approved", "created_at": 1.0})
    for email in ("sam@x.test", "kim@x.test"):
        body = {"email": email, "first_name": "A", "last_name": "B", "run_groups": ["gx"], "build_groups": ["gx"]}
        assert client.post("/api/v1/people", json=body, headers=ADMIN).status_code == 200
    access.set_group_access(ORG, "g1", {"sam@x.test": ["view", "create", "edit", "submit"]})


def _app(app_id: str, **extra) -> dict:
    return {"id": app_id, "name": app_id.upper(), "login_url": f"https://{app_id}.test/login?token=SECRET#frag", **extra}


def test_authors_add_admin_removes_and_urls_lose_their_query(cloud):
    put = lambda who, apps: client.put("/api/v1/groups/g1/apps", json={"apps": apps}, headers=who)  # noqa: E731
    first = put(SAM, [_app("gst")])
    assert first.status_code == 200 and first.json()["apps"][0]["login_url"] == "https://gst.test/login"
    assert put(SAM, [_app("gst"), _app("traces")]).status_code == 200
    assert put(SAM, [_app("gst")]).status_code == 403  # an author cannot remove
    assert put(ADMIN, [_app("gst")]).status_code == 200  # the admin can
    assert client.put("/api/v1/groups/g1/apps", json={"apps": [_app("Bad Id")]}, headers=ADMIN).status_code == 400


def test_a_person_sees_only_the_lists_of_groups_they_can_see(cloud):
    client.put("/api/v1/groups/g1/apps", json={"apps": [_app("gst")]}, headers=ADMIN)
    assert list(client.get("/api/v1/groups/apps", headers=SAM).json()["groups"]) == ["g1"]
    assert client.get("/api/v1/groups/apps", headers=KIM).json()["groups"] == {}
    assert client.put("/api/v1/groups/g1/apps", json={"apps": [_app("x")]}, headers=KIM).status_code == 403
