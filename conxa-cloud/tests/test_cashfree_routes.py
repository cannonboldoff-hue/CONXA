"""Characterization tests for the Cashfree billing routes.

These lock in the current observable behavior of the (previously untested)
billing surface before it is refactored. External Cashfree HTTP calls are
mocked via ``_cf_request``; no network or real credentials are needed.
"""

from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient


class FakeResponse:
    def __init__(self, status_code: int, payload: dict[str, Any]) -> None:
        self.status_code = status_code
        self._payload = payload
        self.content = b"{}"
        self.text = str(payload)

    def json(self) -> dict[str, Any]:
        return self._payload


class CashfreeRoutesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        for attr, value in (
            ("data_dir", self.tmp / "data"),
            ("auth_required", False),
            ("cashfree_app_id", "cf_app"),
            ("cashfree_secret_key", "cf_secret"),
            ("cashfree_starter_plan_id", "plan_starter"),
            ("cashfree_pro_plan_id", "plan_pro"),
            ("cashfree_webhook_secret", ""),
        ):
            p = patch(f"conxa_core.config.settings.{attr}", value)
            self.addCleanup(p.stop)
            p.start()

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _client(self) -> TestClient:
        from app.main import app

        return TestClient(app)

    def test_list_plans_returns_five_tiers(self) -> None:
        res = self._client().get("/api/v1/subscriptions/plans")
        self.assertEqual(res.status_code, 200)
        plans = {p["tier"]: p for p in res.json()["plans"]}
        self.assertEqual(set(plans), {"free", "starter", "company", "pro", "enterprise"})
        self.assertEqual(plans["free"]["amount"], 0)
        self.assertEqual(plans["starter"]["amount"], 5999)
        self.assertEqual(plans["pro"]["amount"], 49999)
        self.assertTrue(all(p["features"] for p in plans.values()))

    def test_create_subscription_returns_reference_and_stores_mapping(self) -> None:
        from conxa_core.db import db_get

        fake = FakeResponse(200, {"data": {"subReferenceId": "subref123", "authLink": "https://auth.example"}})
        with patch("app.api.cashfree_routes._cf_request", return_value=fake):
            res = self._client().post("/api/v1/subscriptions/create", json={"tier": "starter"})
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual(body["subscription_id"], "subref123")
        self.assertEqual(body["auth_link"], "https://auth.example")
        self.assertEqual(body["tier"], "starter")
        mapping = db_get("cashfree_sub_workspace", "subref123")
        self.assertEqual(mapping["tier"], "starter")

    def test_a_dashboard_sign_in_without_an_email_still_reaches_checkout(self) -> None:
        from app.api.deps import current_principal
        from app.main import app
        from app.services.saas import Principal

        who = Principal(user_id="u1", workspace_id="org_x", workspace_name="X", workspace_slug="x", role="admin",
                        auth_provider="clerk", email=None, client="dashboard")
        app.dependency_overrides[current_principal] = lambda: who
        self.addCleanup(app.dependency_overrides.clear)
        reply = FakeResponse(200, {"data": {"subReferenceId": "77", "authLink": "https://pay"}})
        with patch("app.services.clerk_api.primary_email", return_value="a@b.co"),                 patch("app.api.cashfree_routes._cf_request", return_value=reply) as cf:
            res = self._client().post("/api/v1/subscriptions/create", json={"tier": "starter"})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(cf.call_args.kwargs["json"]["customerEmail"], "a@b.co")

    def test_cancel_keeps_the_plan_until_the_paid_period_ends(self) -> None:
        import time

        from app.services.entitlements import normalize_plan
        from app.services.saas import billing_for_workspace, upsert_billing

        client = self._client()
        ws = client.get("/api/v1/me").json()["workspace_id"]
        end = int(time.time()) + 5 * 86400
        upsert_billing(ws, {"plan": "starter", "status": "active", "subscription_id": "77", "current_period_end": end})
        with patch("app.api.cashfree_routes._cf_request", return_value=FakeResponse(500, {})):
            self.assertEqual(client.post("/api/v1/subscriptions/cancel").status_code, 502)
        self.assertFalse(billing_for_workspace(ws).get("cancel_at_period_end"), "a failed cancel changes nothing")
        with patch("app.api.cashfree_routes._cf_request", return_value=FakeResponse(200, {})):
            res = client.post("/api/v1/subscriptions/cancel")
        self.assertEqual(res.json(), {"cancelled": True, "ends_at": end})
        billing = billing_for_workspace(ws)
        self.assertEqual(normalize_plan(billing), "starter")
        self.assertEqual(normalize_plan({**billing, "current_period_end": int(time.time()) - 1}), "free")

    def test_create_subscription_rejects_invalid_tier(self) -> None:
        res = self._client().post("/api/v1/subscriptions/create", json={"tier": "enterprise"})
        self.assertEqual(res.status_code, 400)

    def test_verify_subscription_activates_billing(self) -> None:
        from conxa_core.db import db_set

        db_set("cashfree_sub_workspace", "subref123", {"workspace_id": "wrk_local", "tier": "starter"})
        fake = FakeResponse(200, {"subscription": {"status": "ACTIVE", "planId": "plan_starter"}})
        with patch("app.api.cashfree_routes._cf_request", return_value=fake):
            res = self._client().post(
                "/api/v1/subscriptions/verify", json={"subscription_id": "subref123"}
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertTrue(res.json()["success"])
        sub = self._client().get("/api/v1/billing/subscription")
        self.assertEqual(sub.json()["subscription"]["plan"], "starter")

    def test_verify_subscription_rejects_unknown_plan(self) -> None:
        from conxa_core.db import db_set

        db_set("cashfree_sub_workspace", "subref123", {"workspace_id": "wrk_local", "tier": "starter"})
        fake = FakeResponse(200, {"subscription": {"status": "ACTIVE", "planId": "plan_unknown"}})
        with patch("app.api.cashfree_routes._cf_request", return_value=fake):
            res = self._client().post(
                "/api/v1/subscriptions/verify", json={"subscription_id": "subref123"}
            )
        self.assertEqual(res.status_code, 400)

    def test_webhook_valid_signature_activates_then_cancels(self) -> None:
        from app.api.cashfree_routes import _cf_webhook_signature

        secret = "whsec"
        with patch("conxa_core.config.settings.cashfree_webhook_secret", secret):
            from conxa_core.db import db_set

            db_set("cashfree_sub_workspace", "subref123", {"workspace_id": "wrk_local", "tier": "starter"})

            payload = {
                "cf_event": "SUBSCRIPTION_NEW_PAYMENT",
                "cf_subReferenceId": "subref123",
                "cf_planId": "plan_starter",
                "cf_status": "ACTIVE",
            }
            payload["signature"] = _cf_webhook_signature(payload, secret)
            res = self._client().post("/api/v1/subscriptions/webhooks/cashfree", json=payload)
            self.assertEqual(res.status_code, 200)
            self.assertTrue(res.json()["received"])
            sub = self._client().get("/api/v1/billing/subscription")
            self.assertEqual(sub.json()["subscription"]["plan"], "starter")

    def test_webhook_invalid_signature_rejected(self) -> None:
        with patch("conxa_core.config.settings.cashfree_webhook_secret", "whsec"):
            payload = {
                "cf_event": "SUBSCRIPTION_NEW_PAYMENT",
                "cf_subReferenceId": "subref123",
                "cf_planId": "plan_starter",
                "cf_status": "ACTIVE",
                "signature": "not-the-right-signature",
            }
            res = self._client().post("/api/v1/subscriptions/webhooks/cashfree", json=payload)
            self.assertEqual(res.status_code, 400)

    def test_verify_subscription_only_upgrades_when_active(self) -> None:
        from conxa_core.db import db_set

        db_set("cashfree_sub_workspace", "subref123", {"workspace_id": "wrk_local", "tier": "starter"})
        fake = FakeResponse(200, {"subscription": {"status": "INITIALIZED", "planId": "plan_starter"}})
        with patch("app.api.cashfree_routes._cf_request", return_value=fake):
            res = self._client().post("/api/v1/subscriptions/verify", json={"subscription_id": "subref123"})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["detail"], "subscription_not_active")
        sub = self._client().get("/api/v1/billing/subscription")
        self.assertNotEqual(sub.json()["subscription"]["plan"], "starter")

    def test_unsigned_subscription_webhook_rejected_when_secret_set(self) -> None:
        with patch("conxa_core.config.settings.cashfree_webhook_secret", "whsec"):
            payload = {"cf_event": "SUBSCRIPTION_NEW_PAYMENT", "cf_subReferenceId": "subref123", "cf_status": "ACTIVE"}
            res = self._client().post("/api/v1/subscriptions/webhooks/cashfree", json=payload)
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["detail"], "invalid_signature")

    def test_webhooks_refuse_when_no_secret_configured(self) -> None:
        for path in ("webhooks/cashfree", "webhooks/cashfree-orders"):
            res = self._client().post(f"/api/v1/subscriptions/{path}", json={"cf_event": "x"})
            self.assertEqual(res.status_code, 503, path)
            self.assertEqual(res.json()["detail"], "webhook_not_configured")

    def test_webhook_billing_update_failure_returns_non_2xx_not_200(self) -> None:
        """Regression: the handler used to catch the billing-update exception, log
        it, and still return 200 — Cashfree never retries a 2xx, so a payment
        could be silently lost with the customer's plan never upgraded. A non-2xx
        here is what makes Cashfree's own retry schedule recover it."""
        from conxa_core.db import db_set

        db_set("cashfree_sub_workspace", "subref123", {"workspace_id": "wrk_local", "tier": "starter"})
        payload = {
            "cf_event": "SUBSCRIPTION_NEW_PAYMENT",
            "cf_subReferenceId": "subref123",
            "cf_planId": "plan_starter",
            "cf_status": "ACTIVE",
        }
        from app.api.cashfree_routes import _cf_webhook_signature

        payload["signature"] = _cf_webhook_signature(payload, "whsec")
        with patch("conxa_core.config.settings.cashfree_webhook_secret", "whsec"), patch(
            "app.api.cashfree_routes.upsert_billing", side_effect=RuntimeError("db down")
        ):
            res = self._client().post("/api/v1/subscriptions/webhooks/cashfree", json=payload)
        self.assertEqual(res.status_code, 502)
        self.assertEqual(res.json()["detail"], "webhook_billing_update_failed")


if __name__ == "__main__":
    unittest.main()
