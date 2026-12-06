"""Hours given back: only runs that worked, only workflows with a minutes-by-hand figure (T7b)."""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_set
from app.main import app
from app.services import fleet, tracking_analytics
from app.services.saas import upsert_billing

from tests.test_access_approvals import ADMIN, ORG, SALES, SLUG, _claims, _make_group
from tests.test_fixes import _live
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


def _impact(r="30d"):
    res = client.get(f"/api/v1/impact?range={r}", headers=ADMIN)
    assert res.status_code == 200, res.text
    return res.json()


def _minutes(**per):
    tracking_analytics.write_assumptions(ORG, {"hourly_rate": 60, "per_workflow": per}, user_id="u")


def test_only_runs_that_worked_count():
    _live()
    _minutes(**{f"{SLUG}/pay": 10})
    for _ in range(6):
        _run(ago_s=100)
    _run(ok=False, ago_s=100)
    out = _impact()
    # 6 runs x (10 min - 20 s) = 58 min
    assert out["runs_worked"] == 6 and out["hours_saved"] == 0.97 and out["by_workflow"][0]["runs_worked"] == 6


def test_a_workflow_without_minutes_is_excluded_not_guessed():
    _live()
    _minutes()
    _run(ago_s=100)
    out = _impact()
    assert out["hours_saved"] == 0 and out["by_workflow"] == [] and [e["skill_slug"] for e in out["excluded"]] == ["pay"]


def test_recorded_minutes_are_found_under_either_key():
    _live()
    for key in (f"{ORG}/pay", f"{SLUG}/pay"):
        _minutes(**{key: 30})
        _run(ago_s=100)
        assert _impact()["by_workflow"][0]["minutes_by_hand"] == 30


def test_the_recording_seed_uses_the_form_the_roi_looks_for():
    tracking_analytics.seed_recorded_baseline("org_ABC", "pay", 120)
    assert tracking_analytics.read_assumptions("org_ABC")["per_workflow"] == {"org_abc/pay": 2.0}


def test_by_group_adds_up_to_the_total():
    _live()
    _minutes(**{f"{SLUG}/pay": 15})
    for _ in range(4):
        _run(ago_s=100)
    out = _impact()
    assert round(sum(g["hours"] for g in out["by_group"]), 2) == out["hours_saved"] and out["by_group"][0]["name"] == "Sales"


def test_monthly_series_has_six_months():
    _live()
    _minutes(**{f"{SLUG}/pay": 15})
    _run(ago_s=100)
    months = _impact()["monthly"]
    assert len(months) == 6 and months[-1]["month"] == time.strftime("%Y-%m", time.gmtime()) and months[-1]["hours"] > 0
