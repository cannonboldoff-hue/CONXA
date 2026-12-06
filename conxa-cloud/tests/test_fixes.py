"""The admin's fix cards: list, Deploy, Undo, Reject, Not now (T4)."""

from __future__ import annotations

import base64
import json
import time

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_get, db_set
from app.api.skillpack_storage import skillpack_versions_ns
from app.main import app
from app.services import access, notices, release_channel
from app.services.saas import upsert_billing

from tests.test_access_approvals import (
    ADMIN, ADMIN_EMAIL, BUILDER, EVE, ORG, RIA, SALES, SAM, SLUG, _as, _claims, _make_group, _setup_people,
)

client = TestClient(app)
A = {"type": "click", "selector": "#a", "intent": "click_save"}
B = {"type": "click", "selector": "#b", "intent": "click_pay"}
C = {"type": "fill", "selector": "#c", "value": "x"}
FIX = {"type": "click", "selector": "#b2", "intent": "click_pay"}


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    upsert_billing(ORG, {"plan": "starter"})


def _b64(obj) -> str:
    return base64.b64encode(json.dumps(obj).encode()).decode()


def _live() -> None:
    _make_group(SALES, "Sales")
    access._save_person(ORG, access._new_person(SAM, roles={"builder": True}, status="active"))
    access.grant(ORG, SALES, SAM, ["view", "create", "edit", "submit"])
    access._save_person(ORG, access._new_person(RIA, roles={"runner": True}, status="active", name="Ria Rao"))
    access.grant(ORG, SALES, RIA, ["run"])
    body = {"skill_slug": "pay", "group_id": SALES, "skill_pack_version": "1.0.0", "workflow_id": "pay", "workflow_name": "Pay",
            "files": [{"path": "execution.json", "content_base64": _b64([A, B, C])}]}
    assert client.post("/api/v1/workflows/v2/skill-packs/upload", json=body, headers=BUILDER).status_code == 200
    assert client.post("/api/v1/workflows/v2/releases/1.0.0/release?skill_slug=pay", headers=ADMIN).status_code == 200


def _post_fix(failure=None):
    body = {"skill_slug": "pay", "base_version": "1.0.0", "first_step": 1, "last_step": 1,
            "execution_json_base64": _b64([A, FIX, C]), "ai_source": "company", "model": "m"}
    if failure is not None:
        body["failure"] = failure
    r = client.post("/api/v1/workflows/v2/ai-fixes", json=body, headers=_as(RIA))
    assert r.status_code == 200, r.text
    return r.json()["version"]


FAIL = {"code": "selector_missing", "step_index": 1, "run_id": "r_1", "at": 1700000000000, "trigger": "manual"}
FID = "pay@1.0.1"


def _act(action: str, headers=ADMIN, **body):
    return client.post(f"/api/v1/fixes/{FID}/{action}", json=body, headers=headers)


def test_a_waiting_fix_is_listed_with_its_three_sentences_and_computer_count():
    _live()
    for install, who in (("m1", RIA), ("m2", SAM)):
        client.post("/api/v1/computer-sign-in", json={"install_id": install}, headers=_as(who))
    access.grant(ORG, SALES, SAM, ["run"])
    _post_fix(FAIL)
    fixes = client.get("/api/v1/fixes?status=waiting", headers=ADMIN).json()["fixes"]
    assert len(fixes) == 1
    f = fixes[0]
    assert (f["fix_id"], f["outcome"], f["computers"], f["group_name"], f["workflow_name"]) == (FID, "waiting", 2, "Sales", "Pay")
    assert f["words"]["what_broke"].startswith("Step 2, “Click pay”, stopped.") and "Ria Rao" in f["words"]["how_fixed"]
    assert f["technical"]["failure_type"] == "element_moved" and f["technical"]["failure_code"] == "selector_missing"
    assert client.get(f"/api/v1/fixes/{FID}", headers=ADMIN).json()["fix_id"] == FID
    assert client.get("/api/v1/fixes/nope", headers=ADMIN).status_code == 404


def test_deploy_releases_it_and_writes_the_admins_sentence_in_the_audit():
    _live()
    _post_fix(FAIL)
    res = _act("deploy", reason="I read it and it is fine")
    assert res.status_code == 200, res.text
    card = res.json()
    assert card["outcome"] == "deployed" and card["can_undo"] is True and card["decided_by"]
    assert release_channel.get_stable_version(SLUG, "pay") == "1.0.1"
    events = client.get("/api/v1/audit-events", headers=ADMIN).json()["audit_events"]
    rel = next(e for e in events if e["action"] == "ai_fix_released")
    assert rel["metadata"]["reason"] == "I read it and it is fine" and rel["metadata"]["approver"]
    assert any(n["kind"] == "fix_deployed" for n in notices.listing(ORG, "u")["notices"])


def test_undo_rolls_back_to_the_version_before_the_fix():
    _live()
    _post_fix(FAIL)
    _act("deploy")
    res = _act("undo", reason="wrong")
    assert res.status_code == 200 and res.json()["outcome"] == "rolled_back" and res.json()["can_undo"] is False
    assert release_channel.get_stable_version(SLUG, "pay") == "1.0.0"
    assert any(e["action"] == "ai_fix_rolled_back" for e in client.get("/api/v1/audit-events", headers=ADMIN).json()["audit_events"])
    assert any(n["kind"] == "fix_rolled_back" for n in notices.listing(ORG, "u")["notices"])
    assert _act("undo").status_code == 409


def test_reject_closes_it_and_the_live_version_does_not_move():
    _live()
    _post_fix(FAIL)
    res = _act("reject", reason="no")
    assert res.status_code == 200 and res.json()["outcome"] == "rejected"
    assert release_channel.get_stable_version(SLUG, "pay") == "1.0.0"
    assert any(e["action"] == "ai_fix_rejected" for e in client.get("/api/v1/audit-events", headers=ADMIN).json()["audit_events"])


def test_not_now_hides_it_for_a_day_and_keeps_it_in_waiting(monkeypatch):
    _live()
    _post_fix(FAIL)
    assert _act("snooze").status_code == 200
    att = client.get("/api/v1/dashboard/attention", headers=ADMIN).json()
    assert not any(i["kind"] == "ai_fix_waiting" for i in att["items"]) and att["counts"]["fixes_waiting"] == 1
    assert len(client.get("/api/v1/fixes?status=waiting", headers=ADMIN).json()["fixes"]) == 1
    real = time.time
    monkeypatch.setattr("time.time", lambda: real() + 86401)
    assert any(i["kind"] == "ai_fix_waiting" for i in client.get("/api/v1/dashboard/attention", headers=ADMIN).json()["items"])


def test_fix_actions_are_admin_only():
    _live()
    _post_fix(FAIL)
    for who in (_as(RIA), _as(ADMIN_EMAIL, "admin", "studio"), _as(SAM, "member", "dashboard")):
        for action in ("deploy", "undo", "reject", "snooze"):
            assert _act(action, headers=who).status_code == 403, (who, action)
        assert client.get("/api/v1/fixes", headers=who).status_code == 403


def test_a_reason_longer_than_300_characters_is_refused():
    _live()
    _post_fix(FAIL)
    assert _act("deploy", reason="x" * 301).status_code == 422


def test_an_old_auto_deployed_fix_reads_deployed_automatically():
    _live()
    version = _post_fix(FAIL)
    ns = skillpack_versions_ns(SLUG, "pay")
    row = db_get(ns, version)
    db_set(ns, version, {**row, "status": "published", "ai_fix": {**row["ai_fix"], "allowed_by": "auto", "deployed_at": time.time()}})
    card = client.get(f"/api/v1/fixes/{FID}", headers=ADMIN).json()
    assert card["outcome"] == "deployed" and card["decided_by"] == "Automatic (old setting)"


def test_history_totals_count_held_and_rolled_back():
    _live()
    _post_fix(FAIL)
    _act("deploy")
    now_ms = int(time.time() * 1000)
    batch = {"workspace_id": ORG, "run_id": "r9", "workflow_id": "pay", "workflow_ver": "1.0.1", "uid": "m1", "server_ts": time.time() + 5,
             "events": [{"e": "wf_start", "ts": now_ms + 1000}, {"e": "wf_ok", "dur": 1, "tot": 3, "rec": 0}]}
    db_set(f"tracking/{SLUG}", "r9", [batch])
    db_set("tracking_tokens", SLUG, {"company": SLUG, "workspace_id": ORG, "token": "t"})
    res = client.get("/api/v1/fixes?status=history", headers=ADMIN).json()
    assert res["totals"] == {"fixes": 1, "held": 1, "rolled_back": 0}
    assert res["fixes"][0]["held"] == {"worked": 1, "runs": 1}
    _act("undo")
    assert client.get("/api/v1/fixes?status=history", headers=ADMIN).json()["totals"]["rolled_back"] == 1


def test_the_same_rules_hold_through_the_old_release_routes():
    _live()
    version = _post_fix(FAIL)
    assert client.post(f"/api/v1/workflows/v2/releases/{version}/release?skill_slug=pay", headers=ADMIN).status_code == 200
    row = db_get(skillpack_versions_ns(SLUG, "pay"), version)
    assert row["ai_fix"]["deployed_at"] and row["released_at"]
    assert any(e["action"] == "ai_fix_released" for e in client.get("/api/v1/audit-events", headers=ADMIN).json()["audit_events"])
