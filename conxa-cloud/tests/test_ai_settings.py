"""The two AI settings the admin picks: who gets the key, and that company mode never reaches Conxa's AI."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_get

from app.main import app
from app.services.saas import upsert_billing
sys.path.insert(0, str(Path(__file__).parent))
from test_access_approvals import ADMIN, BUILDER, ORG, RIA, SALES, SAM, _as, _claims, _invite

client = TestClient(app)
TEST_KEY_B64 = "ahhYJyeFhnc/i4UW3Z7UYidOmc8n+rW1o43rVH1ziw8="
COMPANY = {"source": "company", "endpoint": "https://ai.acme.test/v1", "model": "acme-1", "api_key": "acme-secret"}
STUDIO_HEADER = {"X-Conxa-Client": settings.llm_proxy_client_header}


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr(settings, "byok_encryption_key", TEST_KEY_B64)
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    upsert_billing(ORG, {"plan": "starter"})
    assert _invite(SAM, {"builder": True}, {SALES: ["view", "create"]}).status_code == 200
    assert _invite(RIA, {"execute": True}, {SALES: ["run"]}).status_code == 200


def _set(job: str, body: dict, headers=ADMIN):
    return client.put(f"/api/v1/workspace/ai/{job}", json=body, headers=headers)


def _computer(email: str):
    return client.get("/api/v1/workspace/ai/computer", headers=_as(email))


def test_both_jobs_start_on_conxas_ai_and_only_the_admin_changes_them():
    shown = client.get("/api/v1/workspace/ai", headers=ADMIN).json()
    assert [shown[j]["source"] for j in ("building", "running")] == ["conxa", "conxa"]
    assert _set("building", COMPANY, headers=BUILDER).status_code == 403


def test_the_key_is_never_shown_to_the_admin_page_or_stored_in_the_clear():
    r = _set("building", COMPANY)
    assert r.status_code == 200, r.text
    shown = client.get("/api/v1/workspace/ai", headers=ADMIN)
    assert shown.json()["building"]["has_key"] is True
    assert "acme-secret" not in r.text + shown.text + str(db_get("workspace_ai", ORG))


def test_saving_again_without_a_key_keeps_the_stored_one():
    _set("building", COMPANY)
    _set("building", {**COMPANY, "api_key": "", "model": "acme-2"})
    got = _computer(SAM).json()["building"]
    assert (got["model"], got["api_key"]) == ("acme-2", "acme-secret")


def test_a_new_address_does_not_inherit_the_old_key():
    _set("building", COMPANY)
    _set("building", {**COMPANY, "api_key": "", "endpoint": "https://elsewhere.test/v1"})
    assert _computer(SAM).json()["building"]["api_key"] == ""


def test_only_builders_get_the_building_key():
    _set("building", COMPANY)
    assert _computer(SAM).json()["building"]["api_key"] == "acme-secret"
    runner = _computer(RIA)
    assert runner.status_code == 200 and "building" not in runner.json()
    assert "acme-secret" not in runner.text


def test_a_removed_person_gets_nothing():
    _set("building", COMPANY)
    assert client.post(f"/api/v1/people/{SAM}/revoke", headers=ADMIN).status_code == 200
    assert _computer(SAM).status_code == 401


def test_an_address_that_is_not_a_web_address_is_refused():
    assert _set("building", {**COMPANY, "endpoint": "ai.acme.test"}).status_code == 400


@pytest.mark.parametrize("path", ["text", "vision", "text/stream", "decide"])
def test_company_building_ai_means_conxas_ai_refuses_that_workspace(path):
    _set("building", COMPANY)
    r = client.post(
        f"/api/v1/llm/proxy/{path}", headers={**_as(SAM), **STUDIO_HEADER},
        json={"task": "chat_route_intent", "payload": {"prompt": "x"}},
    )
    assert (r.status_code, r.json()["detail"]) == (409, "company_ai_required")


@pytest.mark.parametrize("video,status", [("skip", 409), ("conxa", 503)])
def test_the_recording_video_goes_to_conxa_only_if_the_admin_allows_it(monkeypatch, video, status):
    monkeypatch.setattr(settings, "twelvelabs_api_key", "")  # allowed videos then stop at "not set up"
    _set("building", {**COMPANY, "video": video})
    r = client.post(
        "/api/v1/video/analyze?duration_s=5", content=b"x",
        headers={**_as(SAM), **STUDIO_HEADER, "Content-Type": "application/octet-stream"},
    )
    assert r.status_code == status, r.text


@pytest.mark.parametrize("task,usage,ok", [("run_chat", "execute_chat", True), ("run_list_match", "execute_chat", True), ("workflow_review", "execute_chat", False),
                                           ("run_chat", "compile", False)])  # RIA runs, and does not build
def test_the_app_may_bill_chat_to_the_running_ai_only_for_chat(monkeypatch, task, usage, ok):
    from app.api import llm_proxy_routes

    class Router:
        def route_text(self, *a, **k):
            return {"tool": "list"}

    monkeypatch.setattr(llm_proxy_routes, "get_router", lambda: Router())
    r = client.post("/api/v1/llm/proxy/text", json={"task": task, "payload": {"user_text": "hi"}, "usage_class": usage},
                    headers={**_as(RIA), **STUDIO_HEADER})
    assert (r.status_code == 200) is ok, r.text
    if not ok:
        assert r.status_code in (400, 403), r.text


def test_chat_has_its_own_instructions_and_asks_for_json():
    from conxa_core.llm.client import _openai_body_dict

    body = _openai_body_dict("run_chat", {"user_text": "{}", "model": "m"}, json_mode=True)
    assert body["response_format"] == {"type": "json_object"} and body["messages"][0]["role"] == "system"
    assert '"tool":"run"' in body["messages"][0]["content"] and body["max_tokens"] <= 1024
