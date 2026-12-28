"""Cashfree billing endpoints — plans, subscriptions, monthly add-ons, and webhooks."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

from conxa_core.config import settings
from conxa_core.db import db_get, db_set
from app.api.deps import current_principal
from app.services.entitlements import (
    ADDON_TIERS,
    PLAN_LIMITS,
    PRIVACY_ADDON,
    _plan_computers,
    active_addons,
    normalize_plan,
)
from app.services import access
from app.services.rbac import require_admin
from app.services.saas import Principal, billing_for_workspace, upsert_billing

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])

# Cashfree Subscriptions v1 API (subscription-plans / subscriptions/nonSeamless)
_CF_BASE = {
    "PROD": "https://api.cashfree.com/pg",
    "TEST": "https://sandbox.cashfree.com/pg",
}
_CF_API_VERSION = "2025-01-01"
_CF_ENDED = ("CANCELLED", "CUSTOMER_CANCELLED", "EXPIRED", "COMPLETED", "ON_HOLD")


def _plan_features(tier: str) -> list[str]:
    """Derive the human-readable feature list from the single source of truth
    (``PLAN_LIMITS`` in the entitlements service) so pricing copy can never drift
    from what is actually enforced. Order mirrors the capability ladder in
    docs/cost_model.md §2: reach (seats/computers), spend (credits/tokens), then what
    the plan unlocks (ops depth, retention). Own AI is Business and Enterprise only."""
    limits = PLAN_LIMITS.get(tier, {})

    # Enterprise carries 0 for the numeric limits because they come from contractual
    # overrides in billing metadata, not from this table. Rendering that 0 literally put
    # "0 computers" on the public pricing cards, which reads as a broken tier rather than a
    # negotiated one — so 0 means "agreed per contract" here, never a real ceiling.
    def _machine(n: int | None) -> str:
        if n is None:
            return "Unlimited computers"
        return "Computers agreed per contract" if n == 0 else f"{n} computer" + ("s" if n != 1 else "")

    def _credits(n: int | None) -> str:
        return "Unlimited builds/month" if n is None else f"{n:,} builds/month"

    def _tokens(n: int | None) -> str:
        if n is None:
            return "Unlimited AI credits/month"
        if n >= 1_000_000:
            return f"{n // 1_000_000}M AI credits/month"
        return f"{n // 1_000}K AI credits/month"

    def _ops(ops_tier: str) -> str:
        return {"none": "No ops dashboard", "basic": "Basic dashboard", "full": "Full dashboard, drift detection, audit export"}.get(
            ops_tier, "No ops dashboard"
        )

    def _retention(n: int | None) -> str:
        if n is None:
            return "Full activity history"
        return "No analytics retention" if n == 0 else f"{n}-day analytics retention"

    features = [
        _machine(_plan_computers().get(tier) if tier != "development" else None),
        _credits(limits.get("compile_credits")),
        _tokens(limits.get("human_edit_tokens")),
        _ops(str(limits.get("ops_tier") or "none")),
        _retention(limits.get("analytics_retention_days")),
    ]
    features.append("Group permissions and admin approval")
    if limits.get("own_ai"):
        features.append("Your own AI for building and running (provider key, company gateway or local model)")
    features.append("Unlimited runs while the plan is on")
    if tier in ("enterprise", "development"):
        features.append("Keep workflow data local, or in your own S3-compatible storage")
    return features


# INR (Cashfree uses actual rupees, not paise). Annual is ten monthly payments.
# Internal keys stay free/starter/pro/enterprise; "name" is what customers see.
_TIER_PRICES = {
    "free": ("Trial", 0, 0),
    "starter": ("Office", 5_999, 59_990),
    "company": ("Company", 19_999, 199_990),
    "pro": ("Business", 49_999, 499_990),
    "enterprise": ("Enterprise", 99_999, 999_990),  # floor of a negotiated price
}
TIER_INFO = {
    tier: {
        "name": name,
        "amount": monthly,
        "annual_amount": annual,
        "currency": "INR",
        "period": "monthly" if monthly else None,
        "features": _plan_features(tier),
    }
    for tier, (name, monthly, annual) in _TIER_PRICES.items()
}
INTERVALS = ("monthly", "annual")


def _is_product(product: str) -> bool:
    """A billable thing: a paid plan, an add-on bundle, or the data privacy add-on."""
    return (product in TIER_INFO and product != "free") or product in ADDON_TIERS or product == "privacy"


def _product_info(product: str) -> dict[str, Any]:
    if product in TIER_INFO:
        return TIER_INFO[product]
    return PRIVACY_ADDON if product == "privacy" else ADDON_TIERS[product]


def _amount(product: str, interval: str) -> int:
    info = _product_info(product)
    return info["annual_amount" if interval == "annual" else "amount"]


def _normalize_tier(tier: str) -> str:
    value = str(tier or "").strip().lower()
    return "starter" if value == "basic" else value


def _cf_base() -> str:
    env = (settings.cashfree_env or "TEST").upper()
    return _CF_BASE.get(env, _CF_BASE["TEST"])


def _cf_headers() -> dict[str, str]:
    if not settings.cashfree_app_id or not settings.cashfree_secret_key:
        raise HTTPException(status_code=500, detail="Cashfree credentials not configured")
    return {
        "x-client-id": settings.cashfree_app_id.strip(),
        "x-client-secret": settings.cashfree_secret_key.strip(),
        "x-api-version": _CF_API_VERSION,
        "Content-Type": "application/json",
    }


def _cf_request(method: str, path: str, **kwargs: Any) -> httpx.Response:
    url = f"{_cf_base()}{path}"
    with httpx.Client(timeout=30.0) as client:
        return client.request(method, url, headers=_cf_headers(), **kwargs)


def _configured_plan_ids() -> dict[tuple[str, str], str]:
    """(product, interval) -> Cashfree plan id. A product is a paid tier, an add-on bundle or ``privacy``."""
    return {
        ("starter", "monthly"): settings.cashfree_office_plan_id.strip(),
        ("company", "monthly"): settings.cashfree_company_plan_id.strip(),
        ("pro", "monthly"): settings.cashfree_business_plan_id.strip(),
        ("starter", "annual"): settings.cashfree_office_annual_plan_id.strip(),
        ("company", "annual"): settings.cashfree_company_annual_plan_id.strip(),
        ("pro", "annual"): settings.cashfree_business_annual_plan_id.strip(),
        ("addon_small", "monthly"): settings.cashfree_addon_small_plan_id.strip(),
        ("addon_medium", "monthly"): settings.cashfree_addon_medium_plan_id.strip(),
        ("addon_large", "monthly"): settings.cashfree_addon_large_plan_id.strip(),
        ("privacy", "monthly"): settings.cashfree_privacy_plan_id.strip(),
        ("privacy", "annual"): settings.cashfree_privacy_annual_plan_id.strip(),
    }


def _plan_store_path() -> Path:
    return settings.data_dir / "cashfree_plans.json"


def _read_plan_store() -> dict[str, str]:
    data = db_get("cashfree", "plans")
    if data is not None:
        return data
    path = _plan_store_path()
    if path.exists():
        return json.loads(path.read_text())
    return {}


def _write_plan_store(store: dict[str, str]) -> None:
    db_set("cashfree", "plans", store)
    try:
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        _plan_store_path().write_text(json.dumps(store, indent=2))
    except OSError:
        pass


def _plan_store_key(product: str, interval: str = "monthly") -> str:
    return f"{product}:{_product_info(product)['currency']}:{_amount(product, interval)}"


def _tier_from_plan_store_key(key: str) -> str:
    return _normalize_tier(str(key).split(":", 1)[0])


def _tier_for_plan_id(plan_id: str) -> str | None:
    if not plan_id:
        return None
    for (tier, _interval), configured_plan_id in _configured_plan_ids().items():
        if configured_plan_id and plan_id == configured_plan_id:
            return tier if tier in TIER_INFO else None  # an add-on's plan id is never a tier
    for key, stored_plan_id in _read_plan_store().items():
        if plan_id == stored_plan_id:
            tier = _tier_from_plan_store_key(key)
            if tier in TIER_INFO and tier != "free":
                return tier
    return None


def _addon_for_plan_id(plan_id: str) -> str | None:
    """The add-on a Cashfree plan id belongs to, or None when it is a plan tier or unknown."""
    if not plan_id:
        return None
    for (product, _interval), configured_plan_id in _configured_plan_ids().items():
        if configured_plan_id and plan_id == configured_plan_id and product not in TIER_INFO:
            return product
    for key, stored_plan_id in _read_plan_store().items():
        product = str(key).split(":", 1)[0]
        if plan_id == stored_plan_id and (product in ADDON_TIERS or product == "privacy"):
            return product
    return None


def _record_addon(workspace_id: str, subscription_id: str, addon: str, active: bool) -> None:
    """Keep one row per add-on subscription on billing; an ended one is removed. Never touches the plan."""
    addons = dict(billing_for_workspace(workspace_id).get("addons") or {})
    if active:
        addons[subscription_id] = {"addon": addon, "status": "active"}
    else:
        addons.pop(subscription_id, None)
    upsert_billing(workspace_id, {"addons": addons})


def _parse_next_charge(subscription: dict[str, Any]) -> int | None:
    """The next charge time of a Cashfree subscription, else its expiry (ISO 8601)."""
    for key in ("next_schedule_date", "subscription_expiry_time"):
        value = subscription.get(key)
        if not value:
            continue
        try:
            dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError:
            continue
        return int((dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp())
    return None


def _cf_cancel(subscription_id: str) -> httpx.Response:
    return _cf_request("POST", f"/subscriptions/{subscription_id}/manage",
                       json={"subscription_id": subscription_id, "action": "CANCEL"})


def _exception_detail(exc: Exception) -> str:
    message = str(exc).strip()
    if message and message.lower() != "none":
        return message
    args = [str(arg).strip() for arg in getattr(exc, "args", ()) if arg is not None and str(arg).strip()]
    if args:
        return "; ".join(args)
    return exc.__class__.__name__


def _interval_for_plan_id(plan_id: str) -> str:
    for (_tier, interval), configured_plan_id in _configured_plan_ids().items():
        if configured_plan_id and plan_id == configured_plan_id:
            return interval
    return "annual" if str(plan_id).endswith("_annual") else "monthly"


def _cancel_replaced_subscription(workspace_id: str, new_reference_id: str) -> None:
    """After a plan change the old subscription must stop charging. Best effort: a failure
    is logged loudly for support, and never blocks the new plan."""
    old = str(billing_for_workspace(workspace_id).get("subscription_id") or "")
    if not old or old == new_reference_id or not settings.cashfree_app_id:
        return
    try:
        resp = _cf_cancel(old)
        if resp.status_code not in (200, 201):
            logger.error("cashfree_old_subscription_not_cancelled workspace_id=%s id=%s response=%s",
                         workspace_id, old, resp.text[:300])
    except Exception:  # noqa: BLE001
        logger.exception("cashfree_old_subscription_not_cancelled workspace_id=%s id=%s", workspace_id, old)


def _ensure_plan(tier: str, interval: str = "monthly") -> str:
    """Create or retrieve the Cashfree plan ID for a paid tier or an add-on (``tier`` is the product key)."""
    tier = _normalize_tier(tier)
    if not _is_product(tier):
        raise HTTPException(status_code=400, detail=f"invalid tier: {tier}")
    configured_plan_id = _configured_plan_ids().get((tier, interval), "")
    if configured_plan_id:
        return configured_plan_id
    if settings.auth_required:
        raise HTTPException(
            status_code=409,   # not on sale on this server: an answer, not a crash (T-BUG-09)
            detail=f"Cashfree {tier} plan ID not configured",
        )
    store = _read_plan_store()
    plan_key = _plan_store_key(tier, interval)
    if plan_key in store:
        return store[plan_key]
    info = _product_info(tier)
    plan_id = f"conxa_{tier}_{interval}"
    try:
        resp = _cf_request("POST", "/plans", json={
            "plan_id": plan_id,
            "plan_name": f"Conxa {info['name']} ({interval})"[:40],
            "plan_type": "PERIODIC",
            "plan_currency": info["currency"],
            "plan_recurring_amount": _amount(tier, interval),
            "plan_max_amount": _amount(tier, interval),
            "plan_intervals": 1,
            "plan_interval_type": "YEAR" if interval == "annual" else "MONTH",
        })
        if resp.status_code not in (200, 201):
            # 409 means plan already exists — treat as success
            if resp.status_code != 409:
                logger.error("cashfree_plan_create_failed tier=%s response=%s", tier, resp.text)
                raise HTTPException(status_code=500, detail="cashfree_plan_create_failed")
        store[plan_key] = plan_id
        _write_plan_store(store)
        return plan_id
    except HTTPException:
        raise
    except Exception as exc:
        detail = _exception_detail(exc)
        logger.exception("cashfree_plan_create_failed tier=%s error=%s", tier, detail)
        raise HTTPException(status_code=500, detail="cashfree_plan_create_failed") from exc


@router.get("/plans")
def list_plans() -> dict[str, Any]:
    """Return the four public tiers with features and pricing. This is what the
    marketing pricing page renders — deriving straight from TIER_INFO (itself
    built from PLAN_LIMITS via _plan_features) is what keeps the public price
    sheet from ever drifting out of sync with what's actually enforced. The
    add-on plan is deliberately excluded — it's a checkout item, not a tier."""
    ids = _configured_plan_ids()
    return {
        "plans": [
            {"tier": tier, **TIER_INFO[tier]}
            for tier in ("free", "starter", "company", "pro", "enterprise")
        ],
        # Yearly is offered only when both yearly Cashfree plans exist (a local dev setup creates them on demand).
        "annual_available": not settings.auth_required
        or all(ids.get((tier, "annual")) for tier in ("starter", "company", "pro")),
    }


@router.post("/cancel")
def cancel_subscription(principal: Principal = Depends(current_principal)) -> dict[str, Any]:
    """Stop the renewal. The paid plan stays until the period already paid for ends, then drops to free."""
    require_admin(principal)
    billing = billing_for_workspace(principal.workspace_id)
    subscription_id = str(billing.get("subscription_id") or "")
    if not subscription_id or billing.get("status") != "active":
        raise HTTPException(status_code=409, detail="no_active_subscription")
    resp = _cf_cancel(subscription_id)
    if resp.status_code not in (200, 201):
        logger.error("cashfree_cancel_failed workspace_id=%s response=%s", principal.workspace_id, resp.text[:300])
        raise HTTPException(status_code=502, detail="cashfree_cancel_failed")
    now = int(time.time())
    longest = now + (367 if billing.get("billing_interval") == "annual" else 32) * 86400
    end = int(billing.get("current_period_end") or 0)
    if end <= now:  # no date kept from the payment notice: ask Cashfree before assuming nothing is left
        looked = _cf_request("GET", f"/subscriptions/{subscription_id}")
        if looked.status_code == 200:
            end = _parse_next_charge(looked.json() if looked.content else {}) or 0
    # A missing next-charge date falls back to Cashfree's expiry far in the future: never keep a plan past one period.
    end = min(end, longest)
    if end > now:
        upsert_billing(principal.workspace_id, {"cancel_at_period_end": True, "current_period_end": end})
    else:
        upsert_billing(principal.workspace_id, {"plan": "free", "status": "inactive", "current_period_end": None})
    return {"cancelled": True, "ends_at": end if end > now else None}


@router.post("/create")
async def create_subscription(
    body: dict[str, str],
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Create a Cashfree subscription for a tier. Returns subscription_id and the checkout session."""
    require_admin(principal)
    tier = _normalize_tier(body.get("tier", ""))
    if tier not in ("starter", "company", "pro"):
        raise HTTPException(status_code=400, detail="tier must be 'starter', 'company' or 'pro'")
    interval = str(body.get("interval") or "monthly").strip().lower()
    if interval not in INTERVALS:
        raise HTTPException(status_code=400, detail="interval must be 'monthly' or 'annual'")
    return _start_checkout(principal, tier, interval, body, {"tier": tier})


def _start_checkout(
    principal: Principal,
    product: str,
    interval: str,
    body: dict[str, str],
    mapping_extra: dict[str, str],
) -> dict[str, Any]:
    """Open a Cashfree subscription for a plan tier or an add-on. ``mapping_extra`` ({"tier": ...} or
    {"addon": ...}) is remembered with the workspace so the webhook and verify know what was bought."""
    tier = product
    try:
        plan_id = _ensure_plan(tier, interval)
        info = _product_info(tier)
        amount = _amount(tier, interval)
        sub_id = f"conxa_{principal.workspace_id}_{tier}_{int(time.time())}"
        # The frontend never sends customer_email/customer_phone today (see
        # cashfreeApi.ts's single-argument createCashfreeSubscription call) — every
        # real subscription was silently created under a fake "user@conxa.in"
        # identity. Source the email from the signed-in principal (Clerk-verified)
        # instead of fabricating one; require it explicitly rather than guess.
        customer_email = body.get("customer_email") or access.email_for(principal)
        if not customer_email:
            raise HTTPException(status_code=422, detail="customer_email_required")
        # Cashfree needs a phone number: the admin gave one on the company form.
        profile = access.get_settings(principal.workspace_id).get("profile") or {}
        digits = re.sub(r"\D", "", str(body.get("customer_phone") or profile.get("phone") or ""))
        resp = _cf_request("POST", "/subscriptions", json={
            "subscription_id": sub_id,
            "customer_details": {
                "customer_name": principal.workspace_name or principal.workspace_id,
                "customer_email": customer_email,
                "customer_phone": digits[-10:] or "9999999999",
            },
            "plan_details": {"plan_id": plan_id},
            # The first period is paid while approving the mandate.
            "authorization_details": {"authorization_amount": amount, "authorization_amount_refund": False},
            "subscription_meta": {"return_url": f"{settings.app_url}/billing", "notification_channel": ["EMAIL"]},
            "subscription_expiry_time": "2099-12-31T00:00:00+05:30",
        })
        if resp.status_code not in (200, 201):
            raise HTTPException(
                status_code=500,
                detail=f"cashfree_subscription_create_failed: {resp.text}",
            )
        session_id = str((resp.json() if resp.content else {}).get("subscription_session_id") or "")
        if not session_id:
            raise HTTPException(status_code=500, detail=f"cashfree_no_session_id: {resp.text}")
        # Remember workspace/tier for verify and for webhook delivery.
        db_set("cashfree_sub_workspace", sub_id, {
            "workspace_id": principal.workspace_id,
            "interval": interval,
            **mapping_extra,
        })
        return {
            "subscription_id": sub_id,
            "session_id": session_id,
            "checkout_mode": "production" if _cf_base() == _CF_BASE["PROD"] else "sandbox",
            "plan_id": plan_id,
            "amount": amount,
            "currency": info["currency"],
            "interval": interval,
            **mapping_extra,
        }
    except HTTPException:
        raise
    except Exception as exc:
        detail = _exception_detail(exc)
        logger.exception(
            "cashfree_subscription_create_failed workspace_id=%s tier=%s error=%s",
            principal.workspace_id,
            tier,
            detail,
        )
        raise HTTPException(status_code=500, detail=f"subscription_error: {detail}") from exc


@router.post("/verify")
async def verify_subscription(
    body: dict[str, str],
    principal: Principal = Depends(current_principal),
) -> dict[str, bool]:
    """Verify subscription status via Cashfree API and update billing record."""
    subscription_id = body.get("subscription_id", "")
    if not subscription_id:
        raise HTTPException(status_code=400, detail="missing_fields")
    # Same owner check as add-on verify: a subscription id from the body is only
    # honoured if checkout stored it for this caller's workspace.
    mapping = db_get("cashfree_sub_workspace", subscription_id) or {}
    if str(mapping.get("workspace_id") or "") != principal.workspace_id:
        raise HTTPException(status_code=403, detail="subscription_forbidden")
    if not settings.cashfree_app_id:
        raise HTTPException(status_code=500, detail="Cashfree credentials not configured")
    try:
        resp = _cf_request("GET", f"/subscriptions/{subscription_id}")
        if resp.status_code != 200:
            raise HTTPException(status_code=400, detail=f"subscription_fetch_failed: {resp.text}")
        subscription = resp.json() if resp.content else {}
        status = str(subscription.get("subscription_status") or "").upper()
        plan_id = str((subscription.get("plan_details") or {}).get("plan_id") or "")
        if status == "BANK_APPROVAL_PENDING":
            # The person approved; the bank has not confirmed. Nothing changes until it is ACTIVE.
            return {"success": False, "pending": True}
        addon = str(mapping.get("addon") or "") or _addon_for_plan_id(plan_id)
        if addon:
            # An add-on is its own subscription: it never changes the plan or cancels the plan's subscription.
            if status != "ACTIVE":
                raise HTTPException(status_code=400, detail="subscription_not_active")
            _record_addon(principal.workspace_id, subscription_id, addon, True)
            return {"success": True}
        tier = _tier_for_plan_id(plan_id)
        if not tier or tier == "free":
            raise HTTPException(status_code=400, detail="unknown_plan")
        if status != "ACTIVE":
            raise HTTPException(status_code=400, detail="subscription_not_active")
        _cancel_replaced_subscription(principal.workspace_id, subscription_id)
        upsert_billing(principal.workspace_id, {
            "plan": tier,
            "cancel_at_period_end": False,
            "billing_interval": _interval_for_plan_id(plan_id),
            "status": "active",
            "subscription_id": subscription_id,
            "current_period_end": _parse_next_charge(subscription),
        })
        logger.info(
            "cashfree_subscription_verified workspace_id=%s tier=%s status=%s",
            principal.workspace_id,
            tier,
            status,
        )
        return {"success": True}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"verify_error: {_exception_detail(exc)}") from exc


@router.get("/addons")
def list_addons() -> dict[str, Any]:
    """Add-on catalog for the Billing page (docs/cost_model.md section 3): three monthly bundles and data privacy.
    Shaped like a plan so the page renders both the same way; ``tier`` is the add-on id."""
    bundles = [
        {
            "tier": addon,
            "name": info["name"],
            "amount": info["amount"],
            "currency": info["currency"],
            "period": "monthly",
            "features": [
                f"+{info['computers']} computers",
                f"+{info['compile_credits']} builds a month",
                f"+{info['human_edit_tokens'] // 1_000_000}M AI credits a month",
                "Paid plans only; stop any time",
            ],
        }
        for addon, info in sorted(ADDON_TIERS.items(), key=lambda kv: kv[1]["amount"])
    ]
    privacy = {
        "tier": "privacy",
        "name": PRIVACY_ADDON["name"],
        "amount": PRIVACY_ADDON["amount"],
        "annual_amount": PRIVACY_ADDON["annual_amount"],
        "currency": PRIVACY_ADDON["currency"],
        "period": "monthly",
        "features": [
            "Nothing you send is used to train Conxa's AI",
            "Covers the whole company",
            "Office and Company (included in Business and Enterprise)",
        ],
    }
    return {"addons": [*bundles, privacy]}


@router.post("/addons/subscribe")
async def subscribe_addon(
    body: dict[str, str],
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Start a monthly add-on (a bundle, or data privacy monthly or yearly). Needs an active paid plan. Pays through
    the same return path as a plan: ``/verify`` or the webhook then records it on billing, never changing the plan."""
    require_admin(principal)
    addon = str(body.get("addon") or "").strip().lower()
    if addon not in ADDON_TIERS and addon != "privacy":
        raise HTTPException(status_code=400, detail="unknown_addon")
    interval = str(body.get("interval") or "monthly").strip().lower()
    if interval not in INTERVALS or (addon != "privacy" and interval != "monthly"):
        raise HTTPException(status_code=400, detail="interval must be 'monthly' (or 'annual' for privacy)")
    billing = billing_for_workspace(principal.workspace_id)
    plan = normalize_plan(billing)
    if plan in ("free", "development") or billing.get("status") != "active":
        raise HTTPException(status_code=409, detail="addon_needs_paid_plan")
    if addon == "privacy":
        if plan in PRIVACY_ADDON["included_in"]:
            raise HTTPException(status_code=409, detail="privacy_already_included")
        if "privacy" in active_addons(billing):
            raise HTTPException(status_code=409, detail="privacy_already_active")
    return _start_checkout(principal, addon, interval, body, {"addon": addon})


def _fetch_next_charge(subscription_id: str) -> int | None:
    """A payment notice carries no next-charge date, so ask. Best effort: the plan matters more."""
    try:
        resp = _cf_request("GET", f"/subscriptions/{subscription_id}")
        return _parse_next_charge(resp.json()) if resp.status_code == 200 else None
    except Exception:  # noqa: BLE001
        logger.exception("cashfree_next_charge_lookup_failed id=%s", subscription_id)
        return None


def _cf_webhook_signature(timestamp: str, body: bytes, secret: str) -> str:
    """Cashfree webhook signature: base64 HMAC-SHA256 of the timestamp followed by the raw body."""
    digest = hmac.new(secret.encode(), timestamp.encode() + body, hashlib.sha256).digest()
    return base64.b64encode(digest).decode()


@router.post("/webhooks/cashfree")
async def handle_cashfree_webhook(request: Request) -> dict[str, bool]:
    """Handle Cashfree webhook events for subscriptions."""
    body = await request.body()
    try:
        payload = json.loads(body)
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="invalid_json") from None

    # Public route (Cashfree sends no Clerk token), so the signature is the only gate: fail closed.
    if not settings.cashfree_webhook_secret:
        raise HTTPException(status_code=503, detail="webhook_not_configured")
    timestamp = request.headers.get("x-webhook-timestamp", "")
    received_sig = request.headers.get("x-webhook-signature", "").encode()
    # Cashfree signs with the API secret key; a separately issued webhook secret is accepted too.
    keys = [k.strip() for k in (settings.cashfree_secret_key, settings.cashfree_webhook_secret) if k.strip()]
    if not any(hmac.compare_digest(_cf_webhook_signature(timestamp, body, k).encode(), received_sig) for k in keys):
        raise HTTPException(status_code=400, detail="invalid_signature")

    event_type = payload.get("type", "")
    data = payload.get("data") or {}
    details = data.get("subscription_details") or {}
    subscription_id = str(details.get("subscription_id") or data.get("subscription_id") or "")
    plan_id = str((data.get("plan_details") or {}).get("plan_id") or "")
    status = str(details.get("subscription_status") or "").upper()
    mapping = db_get("cashfree_sub_workspace", subscription_id) or {}
    workspace_id = mapping.get("workspace_id", "")

    activated = event_type == "SUBSCRIPTION_PAYMENT_SUCCESS" or (
        event_type == "SUBSCRIPTION_STATUS_CHANGED" and status == "ACTIVE"
    )
    addon = str(mapping.get("addon") or "") or _addon_for_plan_id(plan_id)
    ended = event_type == "SUBSCRIPTION_STATUS_CHANGED" and status in _CF_ENDED
    if addon and workspace_id and (activated or ended):
        # An add-on is its own subscription: it is recorded or removed, and the plan is never touched.
        try:
            _record_addon(workspace_id, subscription_id, addon, activated)
        except Exception as exc:
            logger.exception("cashfree_webhook_addon_update_failed event=%s workspace_id=%s", event_type, workspace_id)
            raise HTTPException(status_code=502, detail="webhook_addon_update_failed") from exc
        return {"received": True}
    if activated:
        if workspace_id:
            try:
                tier = _tier_for_plan_id(plan_id) or _normalize_tier(mapping.get("tier", ""))
                if tier and tier != "free":
                    current = str(billing_for_workspace(workspace_id).get("subscription_id") or "")
                    if current and current != subscription_id:
                        _cancel_replaced_subscription(workspace_id, subscription_id)
                    charged = _parse_next_charge(details) or _fetch_next_charge(subscription_id)
                    upsert_billing(
                        workspace_id,
                        {
                            "plan": tier,
                            "cancel_at_period_end": False,
                            "billing_interval": mapping.get("interval") or _interval_for_plan_id(plan_id),
                            "status": "active",
                            "subscription_id": subscription_id,
                            # A notice without a date must not erase the one already known.
                            **({"current_period_end": charged} if charged else {}),
                        },
                    )
            except Exception as exc:
                logger.exception(
                    "cashfree_webhook_billing_update_failed event=%s workspace_id=%s",
                    event_type,
                    workspace_id,
                )
                # A 200 here tells Cashfree the event was handled — it never
                # retries a 2xx. Returning it after the actual billing update
                # failed silently drops the event: the customer paid, and their
                # plan never upgraded, with nothing to prompt a retry. A non-2xx
                # makes Cashfree's own retry schedule do the recovery.
                raise HTTPException(status_code=502, detail="webhook_billing_update_failed") from exc
    elif ended:
        billing = billing_for_workspace(workspace_id) if workspace_id else {}
        current = str(billing.get("subscription_id") or "")
        if billing.get("cancel_at_period_end") and int(billing.get("current_period_end") or 0) > time.time():
            logger.info("cashfree_cancel_waits_for_period_end workspace_id=%s", workspace_id)
        elif current and current != subscription_id:
            # The cancel of a subscription this workspace already replaced: nothing to downgrade.
            logger.info("cashfree_stale_cancel_ignored workspace_id=%s id=%s", workspace_id, subscription_id)
        elif workspace_id:
            try:
                upsert_billing(
                    workspace_id,
                    {
                        "plan": "free",
                        "status": "inactive",
                        "current_period_end": None,
                    },
                )
            except Exception as exc:
                logger.exception(
                    "cashfree_webhook_cancel_failed event=%s workspace_id=%s",
                    event_type,
                    workspace_id,
                )
                raise HTTPException(status_code=502, detail="webhook_cancel_failed") from exc
    else:
        logger.info(
            "cashfree_webhook_ignored event=%s subscription_id=%s status=%s",
            event_type,
            subscription_id,
            status,
        )

    return {"received": True}
