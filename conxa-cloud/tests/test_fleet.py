"""Fleet health, the attention list and the rules behind them (T5)."""

from __future__ import annotations

import base64
import json
import time

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_set
from app.main import app
from app.services import access, fleet, notices, saas, tracking
from app.services.saas import upsert_billing

from tests.test_access_approvals import ADMIN, BUILDER, ORG, RIA, SALES, SAM, SLUG, _as, _claims, _make_group
from tests.test_fixes import FAIL, FID, _b64, _live, _post_fix

client = TestClient(app)
_n = [0]


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    monkeypatch.setattr(fleet, "_MEMO_S", 0)
    upsert_billing(ORG, {"plan": "pro"})
    db_set("tracking_tokens", SLUG, {"company": SLUG, "workspace_id": ORG, "token": "t"})


def _run(skill="pay", ok=True, code="selector_missing", step=1, ago_s=60, ver="1.0.0", uid="m1"):
    _n[0] += 1
    ts = int((time.time() - ago_s) * 1000)
    end = {"e": "wf_ok", "dur": 1, "tot": 3, "rec": 0} if ok else {"e": "wf_fail", "fc": code, "fsi": step, "dur": 1}
    batch = {"workspace_id": ORG, "run_id": f"r{_n[0]}", "workflow_id": skill, "workflow_ver": ver, "uid": uid,
             "server_ts": time.time() - ago_s, "events": [{"e": "wf_start", "ts": ts}, end]}
    db_set(f"tracking/{SLUG}", f"r{_n[0]}", [batch])


def _fleet(range_="7d"):
    return client.get(f"/api/v1/dashboard/fleet?range={range_}", headers=ADMIN).json()


def _items():
    return client.get("/api/v1/dashboard/attention", headers=ADMIN).json()["items"]


def test_state_thresholds():
    for _ in range(96):
        _run()
    for _ in range(4):
        _run(ok=False, code="auth_failure", ago_s=2 * 86400)   # 96 of 100 worked: above the 95 % target
    assert _fleet()["state"] == "all_good" and _fleet()["judged"] is True


def test_success_between_the_floor_and_the_target_needs_you_with_one_card(monkeypatch):
    for _ in range(90):
        _run()
    for _ in range(10):
        _run(ok=False, code="bad_input", ago_s=2 * 86400 + 5)    # not recent, so no "failing" item
    f = _fleet()
    assert f["state"] == "needs_you"
    items = _items()
    assert [i["kind"] for i in items] == ["success_below_target"] and items[0]["count"] == 90


def test_below_the_floor_is_trouble_and_few_runs_are_never_judged():
    for _ in range(80):
        _run()
    for _ in range(20):
        _run(ok=False, code="bad_input", ago_s=2 * 86400)
    assert _fleet()["state"] == "trouble"


def test_nine_runs_with_none_worked_are_not_judged():
    for _ in range(9):
        _run(ok=False, code="bad_input", ago_s=2 * 86400)
    f = _fleet()
    assert f["judged"] is False and f["state"] == "all_good"


def test_a_row_with_two_of_nine_worked_is_not_healthy():
    """T-BUG-11: too few runs to judge the fleet, but that row is not "Healthy"."""
    _live()
    for ok in [True] * 2 + [False] * 7:
        _run(ok=ok, ago_s=2 * 86400)
    rows = client.get("/api/v1/workflows/summary", headers=ADMIN).json()["rows"]
    assert rows[0]["word"] == "failing" and _fleet()["judged"] is False


def test_needed_a_person_is_counted_apart_from_failed():
    _run(ok=False, code="fork_decision_needed")
    _run(ok=False, code="selector_missing")
    f = _fleet()
    assert (f["needed_person"], f["failed"], f["worked"], f["runs"]) == (1, 1, 0, 2)
    assert len(f["series"]) == 7 and f["previous"]["runs"] == 0


def test_attention_order_is_fix_then_failing_then_waiting_then_release():
    _live()
    _make_group("g2", "Other")
    for i in range(3):
        _run(skill="other", ok=False, ago_s=100 + i)
    body = {"skill_slug": "other", "group_id": "g2", "skill_pack_version": "1.0.0", "workflow_id": "other",
            "files": [{"path": "execution.json", "content_base64": _b64([{"type": "click"}])}]}
    access.grant(ORG, "g2", SAM, ["view", "create", "edit", "submit"])
    assert client.post("/api/v1/workflows/v2/skill-packs/upload", json=body, headers=BUILDER).status_code == 200
    _post_fix(FAIL)
    kinds = [i["kind"] for i in _items()]
    assert kinds == ["ai_fix_waiting", "workflow_failing", "release_waiting"]


def test_no_group_request_ever_appears():
    from app.api.skillpack_storage import save_known_group

    save_known_group({"slug": SLUG, "group_id": "gx", "group_name": "Asked", "status": "pending"})
    assert _items() == []


def test_an_item_disappears_when_its_cause_is_resolved():
    _live()
    for i in range(3):
        _run(ok=False, ago_s=100 + i)
    assert [i["kind"] for i in _items()] == ["workflow_failing"]
    _run(ok=True, ago_s=1)
    assert _items() == []
    _post_fix(FAIL)
    assert [i["kind"] for i in _items()] == ["ai_fix_waiting"]
    assert client.post(f"/api/v1/fixes/{FID}/deploy", json={}, headers=ADMIN).status_code == 200
    assert _items() == []
    # a run that waits for a person, then ends
    saas.record_audit(ORG, "run_waiting", resource_type="run", user_id="u_ria", metadata={"skill": "pay", "schedule_id": "s1"})
    assert [i["kind"] for i in _items()] == ["run_waiting"]
    saas.record_audit(ORG, "run_finished", resource_type="run", metadata={"skill": "pay", "schedule_id": "s1"})
    assert _items() == []


def test_a_run_waiting_for_a_sign_in_shows_the_person_and_no_run_id():
    _live()
    client.get("/api/v1/me", headers=_as(RIA))   # binds the sign-in id to the roster row
    saas.record_audit(ORG, "run_waiting", resource_type="run", user_id="u_ria", metadata={"skill": "pay", "schedule_id": "s1"})
    item = _items()[0]
    assert item["person"]["email"] == RIA and "run_id" not in item and item["workflow"]["name"] == "Pay"


def test_sign_in_expired_comes_from_the_newest_run():
    _live()
    _run(ok=False, code="auth_failure", ago_s=30)
    assert [i["kind"] for i in _items()] == ["sign_in_expired"] and _items()[0]["app_name"] is None
    _run(ok=True, ago_s=5)
    assert _items() == []


def test_counts_only_reads_no_runs(monkeypatch):
    _live()
    _post_fix(FAIL)

    def boom(_p):
        raise AssertionError("runs were read")

    monkeypatch.setattr(tracking, "_visible_run_records", boom)
    res = client.get("/api/v1/dashboard/attention?counts_only=1", headers=ADMIN)
    assert res.status_code == 200 and res.json() == {"items": [], "counts": {"fixes_waiting": 1, "releases_waiting": 0}}


ADMIN_ROUTES = [
    ("get", "/api/v1/dashboard/fleet"), ("get", "/api/v1/dashboard/attention"), ("get", "/api/v1/fixes"),
    ("get", "/api/v1/fixes/pay@1.0.1"), ("post", "/api/v1/fixes/pay@1.0.1/deploy"), ("post", "/api/v1/fixes/pay@1.0.1/undo"),
    ("post", "/api/v1/fixes/pay@1.0.1/reject"), ("post", "/api/v1/fixes/pay@1.0.1/snooze"),
    ("get", "/api/v1/groups/summary"), ("get", "/api/v1/workflows/summary"), ("get", "/api/v1/workflows/pay/runs"),
    ("get", "/api/v1/tracking/workflows/org_acme/pay"),
    ("get", "/api/v1/people"), ("get", "/api/v1/groups/g/access"), ("put", "/api/v1/groups/g/access/a@b.test"),
    ("get", "/api/v1/computers"), ("post", "/api/v1/computers/m1/sign-out"), ("get", "/api/v1/impact"),
    ("post", "/api/v1/groups"), ("patch", "/api/v1/groups/g"),
]


@pytest.mark.parametrize("method,path", ADMIN_ROUTES)
def test_admin_routes_refuse_app_tokens(method, path):
    body = {"name": "x", "role": "run", "confirm_text": ""}
    res = getattr(client, method)(path, headers=_as("boss@acme.test", "admin", "studio"), **({"json": body} if method != "get" else {}))
    assert res.status_code in (403,), (path, res.status_code, res.text)


def test_every_plan_keeps_full_history():
    upsert_billing(ORG, {"plan": "free"})
    _run(ago_s=6 * 86400)
    _run(ago_s=80 * 86400)
    assert _fleet("90d")["runs"] == 2


def test_no_payload_carries_page_text():
    _live()
    hostile = "Pay ₹4,25,000 to ravi@firm.in https://bank.example/x"
    from app.api.skillpack_storage import skillpack_known_skills_ns
    for i in range(3):
        _run(ok=False, ago_s=50 + i)
    batch = {"workspace_id": ORG, "run_id": "rx", "workflow_id": "pay", "workflow_ver": "1.0.0", "uid": "m1", "server_ts": time.time(),
             "label": hostile, "url": hostile, "events": [{"e": "wf_start", "ts": int(time.time() * 1000), "label": hostile},
                                                         {"e": "wf_fail", "fc": "selector_missing", "fsi": 1, "dur": 1, "label": hostile}]}
    db_set(f"tracking/{SLUG}", "rx", [batch])
    _post_fix(FAIL)
    texts = []
    for path in ("/dashboard/fleet", "/dashboard/attention", "/fixes?status=waiting", "/groups/summary", "/workflows/summary",
                 "/workflows/pay/runs", "/tracking/workflows/org_acme/pay", "/computers", "/impact"):
        res = client.get("/api/v1" + path, headers=ADMIN)
        assert res.status_code == 200, (path, res.text)
        texts.append(res.text)
    blob = " ".join(texts)
    for needle in ("ravi@firm.in", "https://", "4,25,000", "bank.example"):
        assert needle not in blob, needle


def test_the_approver_is_named_from_the_sign_in_when_the_people_list_has_no_row():
    # BUG-08: "Someone approved ..." when the approval carried a name but no people-list match.
    assert fleet._person(ORG, "", "", "Kiran N") == {"email": "", "name": "Kiran N"}
    assert fleet._person(ORG, "", "", "") is None
