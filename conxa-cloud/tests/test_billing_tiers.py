"""The four tiers, yearly billing, and what happens to the old subscription on a plan change."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings

from app.api import cashfree_routes
from app.main import app
from app.services.entitlements import PLAN_LIMITS, usage_window_for_billing
from app.services.saas import billing_for_workspace, upsert_billing

client = TestClient(app)


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")


def test_tier_names_prices_and_allowances():
    plans = {p["tier"]: p for p in client.get("/api/v1/subscriptions/plans").json()["plans"]}
    tiers = ("free", "starter", "company", "pro", "enterprise")
    assert [plans[t]["name"] for t in tiers] == ["Trial", "Office", "Company", "Business", "Enterprise"]
    assert [plans[t]["amount"] for t in tiers] == [0, 5_999, 19_999, 49_999, 99_999]
    assert [plans[t]["annual_amount"] for t in tiers] == [0, 59_990, 199_990, 499_990, 999_990]
    assert [PLAN_LIMITS[t]["human_edit_tokens"] for t in tiers] == [2_000_000, 5_000_000, 25_000_000, 75_000_000, 150_000_000]
    assert [PLAN_LIMITS[t]["compile_credits"] for t in tiers] == [15, 50, 200, 500, 1_000]
    assert PLAN_LIMITS["free"]["trial_days"] == 14
    assert [PLAN_LIMITS[t]["own_ai"] for t in tiers] == [False, False, False, True, True]
    for tier in tiers:
        assert not {"execute_seats", "distribution", "white_label", "byok"} & set(PLAN_LIMITS[tier])


def test_yearly_billing_still_resets_allowances_every_month():
    end = int((datetime.now(UTC) + timedelta(days=200)).timestamp())
    period, reset_at = usage_window_for_billing({"current_period_end": end, "billing_interval": "annual"})
    assert period != f"billing:{end}"
    days_left = (datetime.fromisoformat(reset_at.replace("Z", "+00:00")) - datetime.now(UTC)).days
    assert 0 <= days_left <= 31
    assert usage_window_for_billing({"current_period_end": end})[0] == f"billing:{end}"


def _webhook(monkeypatch, event: str, reference: str, status: str):
    monkeypatch.setattr(settings, "cashfree_webhook_secret", "s")
    payload = {"cf_event": event, "cf_subReferenceId": reference, "cf_status": status}
    payload["signature"] = cashfree_routes._cf_webhook_signature(payload, "s")
    return client.post("/api/v1/subscriptions/webhooks/cashfree", json=payload)


def test_cancelling_a_replaced_subscription_does_not_downgrade(monkeypatch):
    from conxa_core.db import db_set

    upsert_billing("org_x", {"plan": "pro", "subscription_id": "new"})
    db_set("cashfree_sub_workspace", "old", {"workspace_id": "org_x", "tier": "starter"})
    assert _webhook(monkeypatch, "SUBSCRIPTION_STATUS_CHANGE", "old", "CANCELLED").status_code == 200
    assert billing_for_workspace("org_x")["plan"] == "pro"

    db_set("cashfree_sub_workspace", "new", {"workspace_id": "org_x", "tier": "pro"})
    _webhook(monkeypatch, "SUBSCRIPTION_STATUS_CHANGE", "new", "CANCELLED")
    assert billing_for_workspace("org_x")["plan"] == "free"
