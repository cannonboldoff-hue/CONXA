"""Installers built by GitHub Actions: admin-only dashboard routes, the CI-only routes, and the files they
store and serve. GitHub is never called: the dispatch is replaced."""

from __future__ import annotations

import base64

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from conxa_core.config import settings

from app.api import installer_build_routes as ib
from app.api.skillpack_storage import write_pack_json_mirror
from app.main import app
from app.services.saas import upsert_billing

client = TestClient(app)

ORG = "org_acme"
SLUG = "org_acme"
STUDIO = settings.clerk_studio_client_ids.split(",")[0]
CI = {"Authorization": "Bearer ci-secret"}
PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 40
PNG_B64 = base64.b64encode(PNG).decode()


def _claims(token: str) -> dict:
    if token.count("|") != 2:  # not a signed-in person's token, like the real verifier says
        raise HTTPException(status_code=401, detail="invalid_clerk_token")
    email, role, kind = token.split("|")
    claims = {"sub": "u_" + email.split("@")[0], "org_id": ORG, "org_role": f"org:{role}", "email": email}
    if kind == "studio":
        claims["client_id"] = STUDIO
    return claims


def _as(email: str, role: str = "member", kind: str = "studio") -> dict:
    return {"Authorization": f"Bearer {email}|{role}|{kind}"}


ADMIN = _as("boss@acme.test", "admin", "dashboard")
STUDIO_ADMIN = _as("boss@acme.test", "admin", "studio")  # a desktop token is never admin


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr(settings, "installer_signing_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    monkeypatch.setattr("app.api.security._ADMIN_TOKEN", "ci-secret")
    monkeypatch.setattr("app.api.updates_routes._ADMIN_TOKEN", "ci-secret")
    monkeypatch.setenv("CONXA_GITHUB_DISPATCH_TOKEN", "gh-secret")
    upsert_billing(ORG, {"plan": "enterprise"})
    dispatched: list[str] = []
    monkeypatch.setattr(ib, "_dispatch_workflow", dispatched.append)
    return dispatched


@pytest.fixture
def dispatched(_env):
    return _env


def _publish():
    write_pack_json_mirror(SLUG, {
        "workspace_id": SLUG, "display_name": "Acme", "sync_token": "SYNC-SECRET",
        "sync_endpoint": "https://cloud.test/api/v1/workflows/v2/org_acme/skill-packs/delta",
        "tracking": {"enabled": True}, "installer_version": "v2",
    })


def _brand(name="Acme Corp", logo=PNG_B64):
    body = {"display_name": name}
    if logo is not None:
        body["logo_base64"] = logo
    return client.put("/api/v1/installer-builds/branding", json=body, headers=ADMIN)


def _start():
    return client.post("/api/v1/installer-builds", json={}, headers=ADMIN)


def _upload(build_id, platform, data=b"INSTALLER-BYTES", name="Acme-Setup"):
    return client.post(f"/api/v1/installer-builds/ci/{build_id}/result?platform={platform}&filename={name}",
                       content=data, headers={**CI, "Content-Type": "application/octet-stream"})


def test_only_a_dashboard_admin_may_use_the_admin_routes():
    for headers in (_as("sam@acme.test"), STUDIO_ADMIN, _as("m@acme.test", "member", "dashboard")):
        assert client.get("/api/v1/installer-builds", headers=headers).status_code == 403
        assert client.post("/api/v1/installer-builds", json={}, headers=headers).status_code == 403
    assert client.get("/api/v1/installer-builds", headers=ADMIN).status_code == 200


def test_fresh_workspace_shows_nothing_built_and_needs_a_publish():
    body = client.get("/api/v1/installer-builds", headers=ADMIN).json()
    assert body["published"] is False and body["configured"] is True and body["building"] is False
    assert {p: v["state"] for p, v in body["platforms"].items()} == {"win": "not_built", "mac": "not_built"}


def test_build_needs_a_first_publish_and_a_company_name(dispatched):
    assert _start().json()["detail"] == "publish_first"
    _publish()
    assert _start().json()["detail"] == "company_name_required"
    assert _brand(logo=None).status_code == 200
    assert _start().status_code == 200
    assert len(dispatched) == 1


def test_logo_must_be_a_png_and_needs_the_branding_plan():
    assert _brand(logo=base64.b64encode(b"GIF89a-not-png").decode()).json()["detail"] == "logo_must_be_png"
    assert _brand(logo="%%%not base64").status_code == 400
    assert _brand().json()["has_logo"] is True
    assert client.get("/api/v1/installer-builds", headers=ADMIN).json()["has_logo"] is True
    assert _brand(logo="").json()["has_logo"] is False  # an empty string removes it
    upsert_billing(ORG, {"plan": "starter"})
    assert _brand().status_code in (402, 403)  # custom branding is an Enterprise feature


def test_one_build_at_a_time(dispatched):
    _publish()
    _brand()
    first = _start().json()
    assert _start().json()["detail"] == "build_in_progress"
    assert dispatched == [first["build_id"]]
    assert client.get("/api/v1/installer-builds", headers=ADMIN).json()["building"] is True


def test_start_says_so_when_building_is_not_set_up(monkeypatch):
    from fastapi import HTTPException

    def not_configured(_build_id):
        raise HTTPException(status_code=503, detail="installer_builds_not_configured")
    monkeypatch.setattr(ib, "_dispatch_workflow", not_configured)
    _publish()
    _brand()
    assert _start().status_code == 503
    assert client.get("/api/v1/installer-builds", headers=ADMIN).json()["building"] is False  # a failed start frees the next try


def test_the_ci_routes_accept_only_the_ci_credential(monkeypatch):
    _publish()
    _brand()
    bid = _start().json()["build_id"]
    url = f"/api/v1/installer-builds/ci/{bid}/inputs"
    for headers in ({}, {"Authorization": "Bearer wrong"}, ADMIN):
        assert client.get(url, headers=headers).status_code == 401
    assert client.get("/api/v1/installer-builds/ci/nope/inputs", headers=CI).status_code == 404
    monkeypatch.setattr("app.api.updates_routes._ADMIN_TOKEN", "")
    assert client.get(url, headers=CI).status_code == 503  # no credential configured: nothing is open


def test_ci_gets_the_inputs_for_its_build():
    _publish()
    _brand()
    bid = _start().json()["build_id"]
    body = client.get(f"/api/v1/installer-builds/ci/{bid}/inputs", headers=CI).json()
    assert body["slug"] == SLUG and body["display_name"] == "Acme Corp" and body["logo_base64"] == PNG_B64
    assert body["pack"]["sync_token"] == "SYNC-SECRET" and body["environment"]
    assert body["version"]


def test_uploaded_installers_are_listed_and_downloadable_per_platform():
    _publish()
    _brand()
    bid = _start().json()["build_id"]
    assert _upload(bid, "win", b"WIN-EXE", "Acme-Setup").status_code == 200
    state = client.get("/api/v1/installer-builds", headers=ADMIN).json()["platforms"]
    assert state["win"]["state"] == "ready" and state["win"]["filename"] == "Acme-Setup.exe"
    assert state["mac"]["state"] == "building"  # the Mac job has not reported yet
    assert _upload(bid, "mac", b"MAC-PKG", "Acme-Setup").status_code == 200
    state = client.get("/api/v1/installer-builds", headers=ADMIN).json()
    assert state["building"] is False and state["platforms"]["mac"]["filename"] == "Acme-Setup.pkg"

    win = client.get(state["platforms"]["win"]["download_url"])
    mac = client.get(state["platforms"]["mac"]["download_url"])
    assert win.content == b"WIN-EXE" and mac.content == b"MAC-PKG"
    assert win.headers["x-conxa-sha256"] and "Acme-Setup.exe" in win.headers["content-disposition"]


def test_a_failed_platform_is_reported_in_plain_words_and_can_be_retried(dispatched):
    _publish()
    _brand()
    bid = _start().json()["build_id"]
    r = client.post(f"/api/v1/installer-builds/ci/{bid}/failed", json={"platform": "mac", "error": "codesign exploded"}, headers=CI)
    assert r.status_code == 200
    mac = client.get("/api/v1/installer-builds", headers=ADMIN).json()["platforms"]["mac"]
    assert mac["state"] == "failed" and "codesign" not in mac["error"]  # the technical reason stays in the log
    assert _start().status_code == 200 and len(dispatched) == 2


def test_downloads_need_a_valid_signature_when_a_key_is_set(monkeypatch):
    monkeypatch.setattr(settings, "installer_signing_key", "k" * 32)
    _publish()
    _brand()
    bid = _start().json()["build_id"]
    _upload(bid, "win")
    url = client.get("/api/v1/installer-builds", headers=ADMIN).json()["platforms"]["win"]["download_url"]
    assert "sig=" in url and client.get(url).status_code == 200
    assert client.get(f"/api/v1/installer-builds/download/{SLUG}/win").status_code == 401
    assert client.get(url.replace("/win?", "/mac?")).status_code == 401  # a link works for its own platform only


def test_download_of_something_never_built_is_404():
    assert client.get(f"/api/v1/installer-builds/download/{SLUG}/win").status_code == 404
    assert client.get(f"/api/v1/installer-builds/download/{SLUG}/linux").status_code == 400


def test_a_rebuild_replaces_the_older_file():
    _publish()
    _brand()
    first = _start().json()["build_id"]
    _upload(first, "win", b"OLD", "Old-Name")
    client.post(f"/api/v1/installer-builds/ci/{first}/failed", json={"platform": "mac"}, headers=CI)
    second = _start().json()["build_id"]
    _upload(second, "win", b"NEW", "New-Name")
    old = ib._artifact_path(SLUG, "win", "Old-Name.exe")
    assert not old.exists() and ib._artifact_path(SLUG, "win", "New-Name.exe").read_bytes() == b"NEW"
