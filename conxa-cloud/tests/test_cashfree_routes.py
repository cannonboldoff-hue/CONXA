"""Characterization tests for the Cashfree billing routes.

These lock in the current observable behavior of the (previously untested)
billing surface before it is refactored. External Cashfree HTTP calls are
mocked via ``_cf_request``; no network or real credentials are needed.
"""

from __future__ import annotations

import json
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


def created(session: str = "sess") -> FakeResponse:
    return FakeResponse(200, {"subscription_session_id": session})


def entity(status: str, plan_id: str) -> FakeResponse:
    return FakeResponse(200, {"subscription_status": status, "plan_details": {"plan_id": plan_id}})


def signed_post(client: TestClient, payload: dict[str, Any], secret: str = "whsec"):
    from app.api.cashfree_routes import _cf_webhook_signature

    body = json.dumps(payload).encode()
    headers = {"x-webhook-timestamp": "1", "x-webhook-signature": _cf_webhook_signature("1", body, secret)}
    return client.post("/api/v1/subscriptions/webhooks/cashfree", content=body, headers=headers)


def paid(sub_id: str) -> dict[str, Any]:
    return {"type": "SUBSCRIPTION_PAYMENT_SUCCESS", "data": {"subscription_id": sub_id}}


def changed(sub_id: str, status: str) -> dict[str, Any]:
    return {"type": "SUBSCRIPTION_STATUS_CHANGED",
            "data": {"subscription_details": {"subscription_id": sub_id, "subscription_status": status}}}


class CashfreeRoutesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        for attr, value in (
            ("data_dir", self.tmp / "data"),
            ("auth_required", False),
            ("cashfree_app_id", "cf_app"),
            ("cashfree_secret_key", "cf_secret"),
            ("cashfree_office_plan_id", "plan_starter"),
            ("cashfree_company_plan_id", "plan_company"),
            ("cashfree_business_plan_id", "plan_pro"),
            ("cashfree_addon_small_plan_id", "plan_small"),
            ("cashfree_privacy_plan_id", "plan_privacy"),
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

        with patch("app.api.cashfree_routes._cf_request", return_value=created()) as cf:
            res = self._client().post("/api/v1/subscriptions/create", json={"tier": "starter"})
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual((body["session_id"], body["checkout_mode"], body["tier"]), ("sess", "sandbox", "starter"))
        self.assertEqual(cf.call_args.args, ("POST", "/subscriptions"))
        self.assertEqual(cf.call_args.kwargs["json"]["subscription_id"], body["subscription_id"])
        self.assertEqual(db_get("cashfree_sub_workspace", body["subscription_id"])["tier"], "starter")

    def test_a_dashboard_sign_in_without_an_email_still_reaches_checkout(self) -> None:
        from app.api.deps import current_principal
        from app.main import app
        from app.services.saas import Principal

        who = Principal(user_id="u1", workspace_id="org_x", workspace_name="X", workspace_slug="x", role="admin",
                        auth_provider="clerk", email=None, client="dashboard")
        app.dependency_overrides[current_principal] = lambda: who
        self.addCleanup(app.dependency_overrides.clear)
        with patch("app.services.clerk_api.primary_email", return_value="a@b.co"),                 patch("app.api.cashfree_routes._cf_request", return_value=created()) as cf:
            res = self._client().post("/api/v1/subscriptions/create", json={"tier": "starter"})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(cf.call_args.kwargs["json"]["customer_details"]["customer_email"], "a@b.co")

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
        fake = entity("ACTIVE", "plan_starter")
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
        fake = entity("ACTIVE", "plan_unknown")
        with patch("app.api.cashfree_routes._cf_request", return_value=fake):
            res = self._client().post(
                "/api/v1/subscriptions/verify", json={"subscription_id": "subref123"}
            )
        self.assertEqual(res.status_code, 400)

    def test_webhook_valid_signature_activates_then_cancels(self) -> None:
        from conxa_core.db import db_set

        db_set("cashfree_sub_workspace", "subref123", {"workspace_id": "wrk_local", "tier": "starter"})
        client = self._client()
        looked = FakeResponse(200, {"next_schedule_date": "2099-01-01T00:00:00+05:30"})
        with patch("conxa_core.config.settings.cashfree_webhook_secret", "whsec"), patch(
            "app.api.cashfree_routes._cf_request", return_value=looked
        ):
            res = signed_post(client, paid("subref123"))
            self.assertEqual(res.status_code, 200, res.text)
            sub = client.get("/api/v1/billing/subscription").json()["subscription"]
            self.assertEqual(sub["plan"], "starter")
            self.assertTrue(sub["current_period_end"])
            # The API secret key signs real Cashfree notices.
            self.assertEqual(signed_post(client, changed("subref123", "CANCELLED"), "cf_secret").status_code, 200)
            self.assertEqual(client.get("/api/v1/billing/subscription").json()["subscription"]["plan"], "free")

    def test_webhook_invalid_signature_rejected(self) -> None:
        with patch("conxa_core.config.settings.cashfree_webhook_secret", "whsec"):
            res = signed_post(self._client(), paid("subref123"), "wrong")
            self.assertEqual(res.status_code, 400)

    def test_verify_subscription_only_upgrades_when_active(self) -> None:
        from conxa_core.db import db_set

        db_set("cashfree_sub_workspace", "subref123", {"workspace_id": "wrk_local", "tier": "starter"})
        fake = entity("INITIALIZED", "plan_starter")
        with patch("app.api.cashfree_routes._cf_request", return_value=fake):
            res = self._client().post("/api/v1/subscriptions/verify", json={"subscription_id": "subref123"})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["detail"], "subscription_not_active")
        sub = self._client().get("/api/v1/billing/subscription")
        self.assertNotEqual(sub.json()["subscription"]["plan"], "starter")

    def test_verify_while_the_bank_confirms_is_pending_and_changes_nothing(self) -> None:
        from conxa_core.db import db_set

        db_set("cashfree_sub_workspace", "subref123", {"workspace_id": "wrk_local", "tier": "starter"})
        with patch("app.api.cashfree_routes._cf_request", return_value=entity("BANK_APPROVAL_PENDING", "plan_starter")):
            res = self._client().post("/api/v1/subscriptions/verify", json={"subscription_id": "subref123"})
        self.assertEqual(res.json(), {"success": False, "pending": True})
        sub = self._client().get("/api/v1/billing/subscription")
        self.assertNotEqual(sub.json()["subscription"]["plan"], "starter")

    # ---- Company's own plan id, and the monthly add-ons (docs/cost_model.md sections 2 and 3) ----

    def _workspace(self, client: TestClient, **billing: Any) -> str:
        from app.services.saas import upsert_billing

        ws = client.get("/api/v1/me").json()["workspace_id"]
        upsert_billing(ws, billing)
        return ws

    def test_company_checkout_uses_its_own_plan_id(self) -> None:
        with patch("app.api.cashfree_routes._cf_request", return_value=created()) as cf:
            res = self._client().post("/api/v1/subscriptions/create", json={"tier": "company"})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["plan_id"], "plan_company")
        self.assertEqual(cf.call_args.kwargs["json"]["plan_details"]["plan_id"], "plan_company")

    def test_production_company_checkout_without_its_plan_id_names_the_missing_one(self) -> None:
        from fastapi import HTTPException

        from app.api.cashfree_routes import _ensure_plan

        with patch("conxa_core.config.settings.auth_required", True), patch(
            "conxa_core.config.settings.cashfree_company_plan_id", ""
        ):
            with self.assertRaises(HTTPException) as ctx:
                _ensure_plan("company")
        self.assertIn("company plan ID not configured", ctx.exception.detail)

    def test_addon_catalog_is_three_bundles_and_privacy(self) -> None:
        addons = {a["tier"]: a for a in self._client().get("/api/v1/subscriptions/addons").json()["addons"]}
        self.assertEqual(list(addons), ["addon_small", "addon_medium", "addon_large", "privacy"])
        self.assertEqual([addons[t]["amount"] for t in addons], [2_999, 7_999, 19_999, 9_999])
        self.assertEqual(addons["privacy"]["annual_amount"], 99_990)

    def test_addon_needs_a_paid_plan(self) -> None:
        client = self._client()
        self._workspace(client, plan="free", status="inactive")
        res = client.post("/api/v1/subscriptions/addons/subscribe", json={"addon": "addon_small"})
        self.assertEqual((res.status_code, res.json()["detail"]), (409, "addon_needs_paid_plan"))

    def test_addon_subscribe_remembers_the_addon_not_a_tier(self) -> None:
        from conxa_core.db import db_get

        client = self._client()
        ws = self._workspace(client, plan="company", status="active")
        with patch("app.api.cashfree_routes._cf_request", return_value=created()) as cf:
            res = client.post("/api/v1/subscriptions/addons/subscribe", json={"addon": "addon_small"})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["plan_id"], "plan_small")
        self.assertEqual(cf.call_args.kwargs["json"]["authorization_details"]["authorization_amount"], 2_999)
        mapping = db_get("cashfree_sub_workspace", res.json()["subscription_id"])
        self.assertEqual((mapping["workspace_id"], mapping["addon"]), (ws, "addon_small"))
        self.assertNotIn("tier", mapping)

    def test_addon_subscribe_refusals(self) -> None:
        client = self._client()
        post = lambda body: client.post("/api/v1/subscriptions/addons/subscribe", json=body)  # noqa: E731
        self._workspace(client, plan="company", status="active")
        self.assertEqual(post({"addon": "nope"}).status_code, 400)
        self.assertEqual(post({"addon": "addon_small", "interval": "annual"}).status_code, 400)
        self._workspace(client, plan="pro", status="active")
        res = post({"addon": "privacy"})
        self.assertEqual((res.status_code, res.json()["detail"]), (409, "privacy_already_included"))
        self._workspace(client, plan="company", status="active", addons={"s": {"addon": "privacy", "status": "active"}})
        res = post({"addon": "privacy"})
        self.assertEqual((res.status_code, res.json()["detail"]), (409, "privacy_already_active"))

    def test_verifying_an_addon_leaves_the_plan_and_its_subscription_alone(self) -> None:
        from app.services.saas import billing_for_workspace
        from conxa_core.db import db_set

        client = self._client()
        ws = self._workspace(client, plan="company", status="active", subscription_id="main")
        db_set("cashfree_sub_workspace", "suba", {"workspace_id": ws, "addon": "addon_small"})
        fake = entity("ACTIVE", "plan_small")
        with patch("app.api.cashfree_routes._cf_request", return_value=fake) as cf:
            res = client.post("/api/v1/subscriptions/verify", json={"subscription_id": "suba"})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(cf.call_count, 1, "no cancel of the plan's own subscription")
        billing = billing_for_workspace(ws)
        self.assertEqual((billing["plan"], billing["subscription_id"]), ("company", "main"))
        self.assertEqual(billing["addons"], {"suba": {"addon": "addon_small", "status": "active"}})

    def test_addon_webhook_cancel_removes_only_the_addon(self) -> None:
        from app.services.saas import billing_for_workspace

        client = self._client()
        ws = self._workspace(
            client, plan="company", status="active", subscription_id="main",
            addons={"suba": {"addon": "addon_small", "status": "active"}},
        )
        from conxa_core.db import db_set

        db_set("cashfree_sub_workspace", "suba", {"workspace_id": ws, "addon": "addon_small"})
        with patch("conxa_core.config.settings.cashfree_webhook_secret", "whsec"):
            res = signed_post(client, changed("suba", "CANCELLED"))
        self.assertEqual(res.status_code, 200)
        billing = billing_for_workspace(ws)
        self.assertEqual((billing["plan"], billing["status"], billing["addons"]), ("company", "active", {}))

    def test_unsigned_subscription_webhook_rejected_when_secret_set(self) -> None:
        with patch("conxa_core.config.settings.cashfree_webhook_secret", "whsec"):
            res = self._client().post("/api/v1/subscriptions/webhooks/cashfree", json=paid("subref123"))
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()["detail"], "invalid_signature")

    def test_webhooks_refuse_when_no_secret_configured(self) -> None:
        for path in ("webhooks/cashfree",):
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
        with patch("conxa_core.config.settings.cashfree_webhook_secret", "whsec"), patch(
            "app.api.cashfree_routes.upsert_billing", side_effect=RuntimeError("db down")
        ), patch("app.api.cashfree_routes._cf_request", return_value=FakeResponse(500, {})):
            res = signed_post(self._client(), paid("subref123"))
        self.assertEqual(res.status_code, 502)
        self.assertEqual(res.json()["detail"], "webhook_billing_update_failed")


if __name__ == "__main__":
    unittest.main()
