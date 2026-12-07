"""The four tiers, yearly billing, and what happens to the old subscription on a plan change."""

from __future__ import annotations

import json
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
    body = json.dumps({"type": event, "data": {"subscription_details": {
        "subscription_id": reference, "subscription_status": status}}}).encode()
    headers = {"x-webhook-timestamp": "1", "x-webhook-signature": cashfree_routes._cf_webhook_signature("1", body, "s")}
    return client.post("/api/v1/subscriptions/webhooks/cashfree", content=body, headers=headers)


def test_cancelling_a_replaced_subscription_does_not_downgrade(monkeypatch):
    from conxa_core.db import db_set

    upsert_billing("org_x", {"plan": "pro", "subscription_id": "new"})
    db_set("cashfree_sub_workspace", "old", {"workspace_id": "org_x", "tier": "starter"})
    assert _webhook(monkeypatch, "SUBSCRIPTION_STATUS_CHANGED", "old", "CANCELLED").status_code == 200
    assert billing_for_workspace("org_x")["plan"] == "pro"

    db_set("cashfree_sub_workspace", "new", {"workspace_id": "org_x", "tier": "pro"})
    _webhook(monkeypatch, "SUBSCRIPTION_STATUS_CHANGED", "new", "CANCELLED")
    assert billing_for_workspace("org_x")["plan"] == "free"


def _row(addon: str, status: str = "active") -> dict:
    return {"addon": addon, "status": status}


def test_bundles_add_to_a_paid_plans_limits_and_ended_ones_do_not():
    from app.services.entitlements import _limits_from_billing

    plain = _limits_from_billing({"plan": "company"})
    with_bundles = _limits_from_billing({
        "plan": "company",
        "addons": {"a": _row("addon_small"), "b": _row("addon_small"), "c": _row("addon_medium", "ended")},
    })
    assert with_bundles["compile_credits"] == plain["compile_credits"] + 40
    assert with_bundles["human_edit_tokens"] == plain["human_edit_tokens"] + 4_000_000
    assert with_bundles["computers"] == plain["computers"] + 10


def test_bundles_are_ignored_on_trial_and_after_the_plan_ends():
    from app.services.entitlements import _limits_from_billing

    addons = {"a": _row("addon_large")}
    assert _limits_from_billing({"plan": "free", "addons": addons}) == _limits_from_billing({"plan": "free"})
    ended = {"plan": "company", "cancel_at_period_end": True, "current_period_end": 1, "addons": addons}
    assert _limits_from_billing(ended) == _limits_from_billing({"plan": "free"})


def test_data_privacy_is_included_above_company_and_otherwise_an_add_on():
    from app.services.entitlements import data_privacy

    assert not data_privacy({"plan": "free", "addons": {"p": _row("privacy")}})
    assert not data_privacy({"plan": "starter"})
    assert data_privacy({"plan": "starter", "addons": {"p": _row("privacy")}})
    assert data_privacy({"plan": "company", "addons": {"p": _row("privacy")}})
    assert not data_privacy({"plan": "company", "addons": {"p": _row("privacy", "ended")}})
    assert data_privacy({"plan": "pro"}) and data_privacy({"plan": "enterprise"})
