"""Data behind the group and workflow pages (T7): summaries, runs tab, honest numbers, versions."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_set
from app.main import app
from app.services import fleet
from app.services.saas import upsert_billing

from tests.test_access_approvals import ADMIN, ORG, RIA, SALES, SLUG, _as, _claims
from tests.test_fixes import FAIL, _live, _post_fix
from tests.test_fleet import _run

client = TestClient(app)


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


def _get(path):
    r = client.get("/api/v1" + path, headers=ADMIN)
    assert r.status_code == 200, (path, r.text)
    return r.json()


def test_group_summary_words_and_counts():
    _live()
    g = _get("/groups/summary")["groups"]
    assert [(x["name"], x["word"], x["workflows"], x["people"], x["needs_you"]) for x in g] == [("Sales", "healthy", 1, 1, 0)]
    for i in range(3):
        _run(ok=False, ago_s=50 + i)
    assert _get("/groups/summary")["groups"][0]["word"] == "failing"


def test_workflow_rows_flag_waiting_release_and_fix_waiting():
    _live()
    _post_fix(FAIL)
    row = _get(f"/workflows/summary?group={SALES}")["rows"][0]
    assert row["skill_slug"] == "pay" and row["fix_waiting"] == "pay@1.0.1" and row["waiting_release"] is None
    assert row["current_version"] == "1.0.0" and row["company"] == SLUG and row["people"] == 1


def test_workflow_summary_is_not_shadowed_by_the_workflow_id_route():
    _live()
    assert "rows" in _get("/workflows/summary")


def test_runs_tab_names_the_person_from_the_computer():
    _live()
    client.post("/api/v1/computer-sign-in", json={"install_id": "m1"}, headers=_as(RIA))
    _run(ok=True, uid="m1")
    run = _get("/workflows/pay/runs")["runs"][0]
    assert run["person"]["email"] == RIA and run["result"] == "worked"


def test_runs_filter_by_result():
    _live()
    _run(ok=True)
    _run(ok=False, code="selector_missing", step=1)
    assert [r["result"] for r in _get("/workflows/pay/runs?result=failed")["runs"]] == ["failed"]
    failed = _get("/workflows/pay/runs?result=failed")["runs"][0]
    assert failed["stopped_at_step"]["index"] == 1 and failed["failure_type"]


def test_honest_numbers_never_invent_wrong_actions():
    _live()
    _run(ok=True)
    _run(ok=False, code="bad_input")
    honest = _get(f"/tracking/workflows/{SLUG}/pay")["honest"]
    assert honest["wrong_actions"] is None and honest["worked_unchanged_rate"] == 0.5


def test_versions_list_marks_ai_fixes():
    _live()
    _post_fix(FAIL)
    rows = _get("/workflows/v2/skill-packs/versions?skill_slug=pay")["versions"]
    by = {r["version"]: r for r in rows}
    assert by["1.0.0"]["origin"] == "recorded" and by["1.0.0"]["fix_id"] is None
    assert by["1.0.1"]["origin"] == "ai_fix" and by["1.0.1"]["fix_id"] == "pay@1.0.1"


def test_a_row_where_nothing_worked_is_never_healthy():
    _live()
    _run(ok=False, ago_s=2 * 86400)   # one old failure: too few runs to judge the fleet, yet not "Healthy" (BUG-08)
    assert _get(f"/workflows/summary?group={SALES}")["rows"][0]["word"] == "failing"
