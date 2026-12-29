"""Workspace entitlements, monthly usage meters, and quota reservations."""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import Any, Iterator

from sqlalchemy import text

from conxa_core.config import settings
from conxa_core.db import _get_engine, db_get, db_list, db_set  # type: ignore[attr-defined]
from app.services.saas import (
    Principal,
    billing_for,
    billing_for_workspace,
    upsert_billing,
)

USAGE_NS = "entitlement_usage"
RESERVATION_NS = "compile_reservations"
WORKFLOW_NS = "entitlement_workflows"

_DOMAIN_RE = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$")

# "ai_credits" is the canonical name of the shared AI credits pool class (CLOUD-25).
# "human_edit" is its legacy wire name, accepted permanently for already-installed Studios,
# and normalized to "ai_credits" the moment a request is metered.
ALLOWED_USAGE_CLASSES = {"compile", "ai_credits", "human_edit", "running_ai"}
LEGACY_USAGE_CLASS_ALIASES = {"human_edit": "ai_credits"}


def normalize_usage_class(usage_class: str) -> str:
    return LEGACY_USAGE_CLASS_ALIASES.get(usage_class, usage_class)


def pool_exceeded_code(usage_class: str) -> str:
    """The error code for an exhausted AI credits pool. Callers that send the new
    "ai_credits" class, or the Running AI's "running_ai", get the new code; legacy
    "human_edit" callers keep the code their error mapping already knows."""
    return "ai_credits_exceeded" if usage_class in ("ai_credits", "running_ai") else "human_edit_pool_exceeded"

# usage classes that draw from the same AI Usage Credits pool/wallet —
# separate *counters* for reporting, not separate quotas. Legacy "human_edit" counters written
# before CLOUD-25 are still summed, so no stored usage row needs migrating.
_POOL_USAGE_CLASSES = ("ai_credits", "human_edit", "running_ai")


def _combined_pool_used(usage: dict[str, Any]) -> int:
    total = 0
    for cls in _POOL_USAGE_CLASSES:
        total += int(usage.get(f"{cls}_input_tokens") or 0) + int(usage.get(f"{cls}_output_tokens") or 0)
    return total

logger = logging.getLogger(__name__)

# The capability ladder (see docs/cost_model.md §2): each tier is not just bigger
# numbers, it unlocks what a workspace can *do*. There is no limit on how many
# distinct product slugs a workspace may publish under — that used to be
# "skill_pack_slots" and was removed 2026-08-08 (see docs/archive/design/Implementation-Plan.md);
# a company slug is just a named group of workflows, not a rationed slot.
# "human_edit_tokens" is the monthly AI token allowance (chat, workflow edits, repairs). Compile
# has its own credits; "compile_token_backstop" and "video_seconds" only bound runaway use.
# See docs/cost_model.md section 6.
PLAN_LIMITS: dict[str, dict[str, Any]] = {
    # docs/cost_model.md section 2 is the table. Keys stay free/starter/pro/enterprise; the names a company sees are
    # Trial/Office/Business/Enterprise, and "company" is the new middle plan. Builds = compile_credits, AI credits =
    # human_edit_tokens. Runs are never limited. Video has no limit and history is full on every plan.
    "free": {
        "compile_credits": 15,
        "human_edit_tokens": 2000000,
        "compile_token_backstop": 2500000,
        "video_seconds": None,
        "trial_days": 14,
        "ops_tier": "full",
        "analytics_retention_days": None,
        "compile_pool": "standard",
        "own_ai": False,
        "vision_fallback_on_exhaustion": False,
    },
    "starter": {
        "compile_credits": 50,
        "human_edit_tokens": 5000000,
        "compile_token_backstop": 6250000,
        "video_seconds": None,
        "trial_days": None,
        "ops_tier": "full",
        "analytics_retention_days": None,
        "compile_pool": "standard",
        "own_ai": False,
        "vision_fallback_on_exhaustion": False,
    },
    "company": {
        "compile_credits": 200,
        "human_edit_tokens": 25000000,
        "compile_token_backstop": 31250000,
        "video_seconds": None,
        "trial_days": None,
        "ops_tier": "full",
        "analytics_retention_days": None,
        "compile_pool": "standard",
        "own_ai": False,
        "vision_fallback_on_exhaustion": False,
    },
    "pro": {
        "compile_credits": 500,
        "human_edit_tokens": 75000000,
        "compile_token_backstop": 93750000,
        "video_seconds": None,
        "trial_days": None,
        "ops_tier": "full",
        "analytics_retention_days": None,
        "compile_pool": "standard",
        "own_ai": True,
        "vision_fallback_on_exhaustion": False,
    },
    "enterprise": {
        "compile_credits": 1000,
        "human_edit_tokens": 150000000,
        "compile_token_backstop": 187500000,
        "video_seconds": None,
        "trial_days": None,
        "ops_tier": "full",
        "analytics_retention_days": None,
        "compile_pool": "enterprise",
        "own_ai": True,
        "vision_fallback_on_exhaustion": False,
    },
    "development": {
        "compile_credits": None,
        "human_edit_tokens": None,
        "compile_token_backstop": None,
        "video_seconds": None,
        "trial_days": None,
        "ops_tier": "full",
        "analytics_retention_days": None,
        "compile_pool": "enterprise",
        "own_ai": True,
        "vision_fallback_on_exhaustion": False,
    },
}

# Monthly add-ons (docs/cost_model.md section 3): Cashfree subscriptions, paid plans only, buyable more than once.
# A bundle adds computers, builds (compile_credits) and AI credits (human_edit_tokens) to the plan's own limits
# while its subscription is active (see _limits_from_billing); active ones sit on billing["addons"].
# The old one-time credit packs are gone; a balance already in the credit wallet is still spent (see _wallet).
ADDON_TIERS: dict[str, dict[str, Any]] = {
    "addon_small": {
        "name": "Add-on Small",
        "amount": 2_999,
        "currency": "INR",
        "computers": 5,
        "compile_credits": 20,
        "human_edit_tokens": 2_000_000,
    },
    "addon_medium": {
        "name": "Add-on Medium",
        "amount": 7_999,
        "currency": "INR",
        "computers": 15,
        "compile_credits": 60,
        "human_edit_tokens": 6_000_000,
    },
    "addon_large": {
        "name": "Add-on Large",
        "amount": 19_999,
        "currency": "INR",
        "computers": 50,
        "compile_credits": 150,
        "human_edit_tokens": 15_000_000,
    },
}
# Data privacy: nothing the company sends is used to train Conxa's AI. Included in Business and Enterprise.
PRIVACY_ADDON: dict[str, Any] = {
    "name": "Data privacy",
    "amount": 9_999,
    "annual_amount": 99_990,
    "currency": "INR",
    "plans": ("starter", "company"),
    "included_in": ("pro", "enterprise", "development"),
}
_BUNDLE_PLANS = ("starter", "company", "pro", "enterprise")

_lock = threading.RLock()


class EntitlementError(Exception):
    def __init__(self, code: str, status_code: int = 403) -> None:
        super().__init__(code)
        self.code = code
        self.status_code = status_code


class _FileKvStore:
    def get(self, namespace: str, key: str) -> Any | None:
        return db_get(namespace, key)

    def set(self, namespace: str, key: str, data: Any) -> None:
        db_set(namespace, key, data)

    def list(self, namespace: str, workspace_id: str | None = None) -> list[Any]:
        rows = db_list(namespace)
        if workspace_id is None:
            return rows
        return [row for row in rows if isinstance(row, dict) and row.get("workspace_id") == workspace_id]


class _SqlKvStore:
    def __init__(self, conn: Any) -> None:
        self.conn = conn

    def get(self, namespace: str, key: str) -> Any | None:
        row = self.conn.execute(
            text("SELECT data FROM kv_store WHERE namespace = :ns AND key = :key"),
            {"ns": namespace, "key": key},
        ).fetchone()
        return row[0] if row else None

    def set(self, namespace: str, key: str, data: Any) -> None:
        self.conn.execute(
            text(
                """
                INSERT INTO kv_store (namespace, key, data)
                VALUES (:ns, :key, CAST(:data AS jsonb))
                ON CONFLICT (namespace, key) DO UPDATE
                SET data = EXCLUDED.data, updated_at = now()
                """
            ),
            {"ns": namespace, "key": key, "data": json.dumps(data)},
        )

    def list(self, namespace: str, workspace_id: str | None = None) -> list[Any]:
        # These namespaces hold every workspace's rows; filtering in SQL keeps a
        # per-workspace read from scanning (and shipping) the whole platform.
        if workspace_id is None:
            sql, params = "SELECT data FROM kv_store WHERE namespace = :ns ORDER BY created_at", {"ns": namespace}
        else:
            sql = (
                "SELECT data FROM kv_store WHERE namespace = :ns AND data->>'workspace_id' = :ws"
                " ORDER BY created_at"
            )
            params = {"ns": namespace, "ws": workspace_id}
        return [row[0] for row in self.conn.execute(text(sql), params).fetchall()]


@contextmanager
def _locked_store(lock_key: str) -> Iterator[_FileKvStore | _SqlKvStore]:
    engine = _get_engine()
    if engine is None:
        with _lock:
            yield _FileKvStore()
        return
    with engine.begin() as conn:
        if engine.dialect.name == "postgresql":
            conn.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": lock_key})
        yield _SqlKvStore(conn)


def _now() -> datetime:
    return datetime.now(UTC)


def _iso(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def current_period(now: datetime | None = None) -> str:
    now = now or _now()
    return now.strftime("%Y-%m")


def reset_at_for_period(period: str) -> str:
    year_s, month_s = period.split("-", 1)
    year = int(year_s)
    month = int(month_s)
    if month == 12:
        reset = datetime(year + 1, 1, 1, tzinfo=UTC)
    else:
        reset = datetime(year, month + 1, 1, tzinfo=UTC)
    return _iso(reset)


def _positive_epoch(value: Any) -> int | None:
    try:
        timestamp = int(value or 0)
    except (TypeError, ValueError):
        timestamp = 0
    return timestamp if timestamp > 0 else None


def _months_before(moment: datetime, months: int) -> datetime:
    total = moment.year * 12 + (moment.month - 1) - months
    year, month = divmod(total, 12)
    return moment.replace(year=year, month=month + 1, day=min(moment.day, 28))


def usage_window_for_billing(billing: dict[str, Any]) -> tuple[str, str]:
    current_period_end = _positive_epoch(billing.get("current_period_end"))
    if current_period_end is not None and billing.get("billing_interval") == "annual":
        # Allowances are monthly even when payment is yearly: slice the year into months.
        end = datetime.fromtimestamp(current_period_end, UTC)
        for back in range(1, 13):
            if _months_before(end, back) <= _now():
                window_end = end if back == 1 else _months_before(end, back - 1)
                return f"billing:{int(window_end.timestamp())}", _iso(window_end)
    if current_period_end is not None:
        reset_at = datetime.fromtimestamp(current_period_end, UTC)
        return f"billing:{current_period_end}", _iso(reset_at)

    period = current_period()
    return period, reset_at_for_period(period)


def normalize_plan(billing: dict[str, Any]) -> str:
    """The plan in force. For now every company in production has at least Business."""
    plan = _billed_plan(billing)
    # shortcut: Business free for all in production (owner, 2026-12-25); remove when charging starts.
    if settings.environment == "prod" and plan not in ("enterprise", "development"):
        return "pro"
    return plan


def _billed_plan(billing: dict[str, Any]) -> str:
    """Resolves a billing record to its effective plan, honoring
    ``plan_expires_at`` — a time-boxed manual grant (see
    ``entitlement_routes.post_assign_plan``) that has passed reverts to
    "free" without needing a downgrade job. Real Cashfree subscriptions never
    set this field, so they're unaffected."""
    expires_at = _positive_epoch(billing.get("plan_expires_at"))
    if expires_at is not None and time.time() >= expires_at:
        return "free"
    # A cancelled subscription keeps its plan until the paid period ends, then reverts without a downgrade job.
    period_end = _positive_epoch(billing.get("current_period_end"))
    if billing.get("cancel_at_period_end") and period_end is not None and time.time() >= period_end:
        return "free"
    value = str(billing.get("plan") or "free").strip().lower()
    if value in ("basic", "team"):
        return "starter"
    if value in PLAN_LIMITS:
        return value
    # This gates every request for the workspace — a hard failure here would
    # take the whole workspace offline over what is almost always a stray
    # admin-tooling typo, not a request-level problem. Falls back to "free"
    # (the safe, least-privileged default) but logs loudly so a workspace
    # silently downgraded to free — including a paying one — gets noticed.
    logger.error("unknown_plan_value plan=%r workspace_billing_keys=%s", value, sorted(billing.keys()))
    return "free"


_QUOTA_ALIASES = {
    "machines": "computers",       # an old contract's machine limit carries over; an old seats override is ignored
    "machine_limit": "computers",
    "computers": "computers",
    "computer_limit": "computers",
    "compile_credits": "compile_credits",
    "monthly_compile_credits": "compile_credits",
    "human_edit_tokens": "human_edit_tokens",
    "monthly_human_edit_tokens": "human_edit_tokens",
    "compile_token_backstop": "compile_token_backstop",
    "video_seconds": "video_seconds",
}

def _plan_computers() -> dict[str, int]:
    """How many computers each plan may sign in (config). A plan missing here is unlimited, and that is logged."""
    try:
        return {str(k): int(v) for k, v in json.loads(settings.plan_computers).items()}
    except (ValueError, TypeError, AttributeError):
        logger.error("invalid_plan_computers value=%r", settings.plan_computers)
        return {}


def active_addons(billing: dict[str, Any]) -> list[str]:
    """Add-on ids (``addon_small`` ... or ``privacy``) whose subscription is active, one entry per subscription."""
    rows = billing.get("addons") or {}
    if not isinstance(rows, dict):
        return []
    return [str(row.get("addon") or "") for row in rows.values() if isinstance(row, dict) and row.get("status") == "active"]


def data_privacy(billing: dict[str, Any]) -> bool:
    """True when nothing this company sends may be used to train Conxa's AI: included in Business and Enterprise,
    otherwise only with the privacy add-on on Office or Company."""
    plan = normalize_plan(billing)
    if plan in PRIVACY_ADDON["included_in"]:
        return True
    return plan in PRIVACY_ADDON["plans"] and "privacy" in active_addons(billing)


def _limits_from_billing(billing: dict[str, Any]) -> dict[str, Any]:
    plan = normalize_plan(billing)
    limits = dict(PLAN_LIMITS[plan])
    limits["computers"] = None if plan == "development" else _plan_computers().get(plan)
    if plan in _BUNDLE_PLANS:  # not on Trial, and not once the plan has ended; a manual override below still wins
        for addon in active_addons(billing):
            bundle = ADDON_TIERS.get(addon)
            if not bundle:
                continue
            for key in ("computers", "compile_credits", "human_edit_tokens"):
                if limits.get(key) is not None:
                    limits[key] += bundle[key]
            if limits.get("compile_token_backstop") is not None:
                limits["compile_token_backstop"] += int(bundle["human_edit_tokens"] * 1.25)
    overrides = billing.get("entitlement_overrides") or billing.get("limits") or {}
    if not isinstance(overrides, dict):
        return limits

    for raw_key, target_key in _QUOTA_ALIASES.items():
        if raw_key not in overrides:
            continue
        raw_value = overrides.get(raw_key)
        if raw_value is None or str(raw_value).lower() == "unlimited":
            limits[target_key] = None
            continue
        try:
            limits[target_key] = max(0, int(raw_value))
        except (TypeError, ValueError):
            # Same reasoning as normalize_plan above: this gates every request,
            # so a malformed override silently falls back to the plan default
            # rather than 500ing every call for the workspace — but it's logged
            # loudly, since a wrong quota override is exactly the kind of thing
            # that should never fail silently in a billing system.
            logger.error(
                "invalid_entitlement_override key=%s value=%r target=%s", raw_key, raw_value, target_key
            )
            continue

    # analytics_retention_days shares the "None = unlimited/forever" sentinel
    # with the quota keys above but isn't a compile/seat quota, so it's kept
    # in its own loop rather than folded into _QUOTA_ALIASES.
    if "analytics_retention_days" in overrides:
        raw_value = overrides.get("analytics_retention_days")
        if raw_value is None or str(raw_value).lower() == "unlimited":
            limits["analytics_retention_days"] = None
        else:
            try:
                limits["analytics_retention_days"] = max(0, int(raw_value))
            except (TypeError, ValueError):
                pass

    if "ops_tier" in overrides and str(overrides["ops_tier"]) in ("none", "basic", "full"):
        limits["ops_tier"] = str(overrides["ops_tier"])
    if "compile_pool" in overrides and str(overrides["compile_pool"]) in ("standard", "enterprise"):
        limits["compile_pool"] = str(overrides["compile_pool"])
    if "vision_fallback_on_exhaustion" in overrides:
        limits["vision_fallback_on_exhaustion"] = bool(overrides["vision_fallback_on_exhaustion"])
    if "blur_all_typed_values" in overrides:
        limits["blur_all_typed_values"] = bool(overrides["blur_all_typed_values"])
    if "trial_days" in overrides:
        raw_value = overrides.get("trial_days")
        limits["trial_days"] = None if raw_value in (None, "") else max(0, int(raw_value))

    return limits


def _wallet(billing: dict[str, Any]) -> dict[str, int]:
    """Read the never-expiring credit wallet off a billing record. Purchased via
    one-time add-on packs; drawn down only after the plan's monthly allowance
    is exhausted, and never reset by billing-period rollover."""
    raw = billing.get("credit_wallet") or {}
    if not isinstance(raw, dict):
        return {"compile_credits": 0, "human_edit_tokens": 0}
    try:
        compile_credits = max(0, int(raw.get("compile_credits") or 0))
    except (TypeError, ValueError):
        compile_credits = 0
    try:
        human_edit_tokens = max(0, int(raw.get("human_edit_tokens") or 0))
    except (TypeError, ValueError):
        human_edit_tokens = 0
    return {"compile_credits": compile_credits, "human_edit_tokens": human_edit_tokens}


def grant_credit_wallet(
    workspace_id: str,
    *,
    compile_credits: int = 0,
    human_edit_tokens: int = 0,
) -> dict[str, int]:
    """Add purchased add-on credits to the workspace wallet (payment confirmed).
    Idempotency is the caller's job — see cashfree_routes' granted-orders guard."""
    current = upsert_billing(workspace_id, {})
    wallet = _wallet(current)
    wallet["compile_credits"] += max(0, int(compile_credits))
    wallet["human_edit_tokens"] += max(0, int(human_edit_tokens))
    upsert_billing(workspace_id, {"credit_wallet": wallet})
    return wallet


def _spend_wallet(
    workspace_id: str,
    *,
    compile_credits: int = 0,
    human_edit_tokens: int = 0,
) -> bool:
    """Atomically draw from the wallet if it can cover the amount. Returns False
    (and spends nothing) when the balance is insufficient. Floored at 0 on
    write so a concurrent-reservation race can't produce a negative balance."""
    current = upsert_billing(workspace_id, {})
    wallet = _wallet(current)
    need_compile = max(0, int(compile_credits))
    need_tokens = max(0, int(human_edit_tokens))
    if wallet["compile_credits"] < need_compile or wallet["human_edit_tokens"] < need_tokens:
        return False
    wallet["compile_credits"] = max(0, wallet["compile_credits"] - need_compile)
    wallet["human_edit_tokens"] = max(0, wallet["human_edit_tokens"] - need_tokens)
    upsert_billing(workspace_id, {"credit_wallet": wallet})
    return True


def usage_key(workspace_id: str, period: str) -> str:
    return f"{workspace_id}:{period}"


def _usage_defaults(workspace_id: str, period: str) -> dict[str, Any]:
    now = _iso(_now())
    return {
        "workspace_id": workspace_id,
        "period": period,
        "compile_credits_used": 0,
        "compile_input_tokens": 0,
        "compile_output_tokens": 0,
        "compile_requests": 0,
        "ai_credits_input_tokens": 0,
        "ai_credits_output_tokens": 0,
        "ai_credits_requests": 0,
        "human_edit_input_tokens": 0,
        "human_edit_output_tokens": 0,
        "human_edit_requests": 0,
        "created_at": now,
        "updated_at": now,
    }


def _get_usage(store: _FileKvStore | _SqlKvStore, workspace_id: str, period: str) -> dict[str, Any]:
    data = store.get(USAGE_NS, usage_key(workspace_id, period))
    usage = _usage_defaults(workspace_id, period)
    if isinstance(data, dict):
        usage.update(data)
    return usage


def _set_usage(store: _FileKvStore | _SqlKvStore, usage: dict[str, Any]) -> None:
    usage["updated_at"] = _iso(_now())
    store.set(USAGE_NS, usage_key(str(usage["workspace_id"]), str(usage["period"])), usage)


def _reservation_defaults(
    *,
    reservation_id: str,
    workspace_id: str,
    period: str,
    workflow_id: str,
    session_id: str,
) -> dict[str, Any]:
    now_ts = time.time()
    now_iso = _iso(_now())
    return {
        "reservation_id": reservation_id,
        "workspace_id": workspace_id,
        "period": period,
        "amount": 1,
        "status": "reserved",
        "workflow_id": workflow_id,
        "session_id": session_id,
        "idempotency_key": reservation_id,
        "created_at": now_iso,
        "updated_at": now_iso,
        "expires_at": now_ts + max(60, int(settings.entitlements_reservation_ttl_secs)),
    }


def _set_reservation(store: _FileKvStore | _SqlKvStore, row: dict[str, Any]) -> None:
    row["updated_at"] = _iso(_now())
    store.set(RESERVATION_NS, str(row["reservation_id"]), row)


def _reservation_matches(row: dict[str, Any], workspace_id: str, period: str) -> bool:
    return row.get("workspace_id") == workspace_id and row.get("period") == period


def _expire_reservations(store: _FileKvStore | _SqlKvStore, workspace_id: str, period: str) -> None:
    now_ts = time.time()
    for row in store.list(RESERVATION_NS, workspace_id):
        if not isinstance(row, dict) or not _reservation_matches(row, workspace_id, period):
            continue
        if row.get("status") != "reserved":
            continue
        try:
            expires_at = float(row.get("expires_at") or 0)
        except (TypeError, ValueError):
            expires_at = 0
        if expires_at <= now_ts:
            row["status"] = "expired"
            _set_reservation(store, row)


def _active_reserved_amount(store: _FileKvStore | _SqlKvStore, workspace_id: str, period: str) -> int:
    now_ts = time.time()
    total = 0
    for row in store.list(RESERVATION_NS, workspace_id):
        if not isinstance(row, dict) or not _reservation_matches(row, workspace_id, period):
            continue
        if row.get("status") != "reserved":
            continue
        try:
            expires_at = float(row.get("expires_at") or 0)
        except (TypeError, ValueError):
            expires_at = 0
        if expires_at > now_ts:
            total += int(row.get("amount") or 0)
    return total


def trial_expired(billing: dict[str, Any]) -> bool:
    """True only for a free-plan workspace past its trial window. Paid and
    development plans never expire regardless of trial_started_at."""
    plan = normalize_plan(billing)
    if plan != "free":
        return False
    trial_days = PLAN_LIMITS["free"]["trial_days"]
    if not trial_days:
        return False
    started = _positive_epoch(billing.get("trial_started_at"))
    if started is None:
        return False
    return time.time() - started > trial_days * 86400


def plan_status(workspace_id: str) -> dict[str, Any]:
    """Whether the plan is on, for a signed-in computer to remember offline.

    ``paid_until`` is an epoch second after which runs and schedules stop, or None for no known end. A
    renewing paid plan has none (a late payment note must never stop a run); a trial ends 14 days after
    it began; a manual grant or a cancelled plan ends when its own date passes."""
    from app.services.saas import billing_for_workspace

    billing = billing_for_workspace(workspace_id)
    plan = normalize_plan(billing)
    if plan == "free":
        started = _positive_epoch(billing.get("trial_started_at"))
        days = PLAN_LIMITS["free"]["trial_days"]
        ends = started + days * 86400 if started is not None and days else None
    else:
        ends = _positive_epoch(billing.get("plan_expires_at"))
        if ends is None and billing.get("cancel_at_period_end"):
            ends = _positive_epoch(billing.get("current_period_end"))
    if plan == "pro" and settings.environment == "prod":
        ends = None  # an old grant or cancelled plan's date must not stop runs while Business is free
    return {"plan": plan, "active": not trial_expired(billing),
            "paid_until": int(ends) if ends is not None else None}


def trial_ends_at(billing: dict[str, Any]) -> str | None:
    plan = normalize_plan(billing)
    trial_days = PLAN_LIMITS["free"]["trial_days"] if plan == "free" else None
    started = _positive_epoch(billing.get("trial_started_at"))
    if plan != "free" or not trial_days or started is None:
        return None
    return _iso(datetime.fromtimestamp(started + trial_days * 86400, UTC))


def compile_pool_for(principal: Principal) -> str:
    """"standard" or "enterprise" — which router pool this workspace's plan compiles against.
    Every plan but Enterprise (and Development) shares the standard pool; an Enterprise pool with
    no keys falls back to standard in the router."""
    limits = _limits_from_billing(billing_for(principal))
    return str(limits.get("compile_pool") or "standard")


def analytics_retention_cutoff_ms(principal: Principal) -> int | None:
    """Epoch-ms cutoff below which telemetry is outside this plan's retention
    window — None means unlimited (Enterprise custom or a None override).
    A cutoff of "now" (Free's 0-day retention) means everything is filtered."""
    billing = billing_for(principal)
    limits = _limits_from_billing(billing)
    days = limits.get("analytics_retention_days")
    if days is None:
        return None
    return int((time.time() - int(days) * 86400) * 1000)


_OPS_TIER_RANK = {"none": 0, "basic": 1, "full": 2}


def ensure_ops_tier(principal: Principal, minimum: str) -> None:
    """Gates the ops surfaces the pilot feedback called out as what enterprises
    actually pay for — dashboard, drift detection, audit export (docs/PRD.md
    §11). ``minimum`` is "basic" or "full"; Free (ops_tier "none") is blocked
    from all of it, Starter ("basic") clears "basic" gates only."""
    billing = billing_for(principal)
    limits = _limits_from_billing(billing)
    have = _OPS_TIER_RANK.get(str(limits.get("ops_tier") or "none"), 0)
    need = _OPS_TIER_RANK.get(minimum, 0)
    if have < need:
        raise EntitlementError("ops_tier_required", 403)


def ensure_trial_active(principal: Principal) -> None:
    """Blocks *building* — compile, human-edit LLM calls, publish, installer
    upload — once a free trial has run past its 14 days. Deliberately not
    called from skill sync or telemetry ingest: execution is local and the
    cloud isn't in that path, so an already-installed machine keeps working
    even after the trial that built it has expired (docs/cost_model.md §2)."""
    billing = billing_for(principal)
    if trial_expired(billing):
        raise EntitlementError("trial_expired", 402)


def _meter(used: int, limit: int | None, *, reserved: int = 0) -> dict[str, Any]:
    if limit is None:
        return {"used": used, "limit": None, "remaining": None, "unlimited": True}
    remaining = max(0, int(limit) - int(used) - int(reserved))
    return {"used": used, "limit": int(limit), "remaining": remaining, "unlimited": False}


def current_entitlements(principal: Principal) -> dict[str, Any]:
    from app.services import access, agent_auth  # access builds on this module

    access.ensure_migrated(principal.workspace_id, principal)
    billing = billing_for(principal)
    plan = normalize_plan(billing)
    limits = _limits_from_billing(billing)
    period, reset_at = usage_window_for_billing(billing)
    workspace_id = principal.workspace_id
    with _locked_store(f"entitlements:{workspace_id}:{period}") as store:
        _expire_reservations(store, workspace_id, period)
        usage = _get_usage(store, workspace_id, period)
        reserved_compile = _active_reserved_amount(store, workspace_id, period)
    human_edit_used = _combined_pool_used(usage)
    running_ai_used = int(usage.get("running_ai_input_tokens") or 0) + int(
        usage.get("running_ai_output_tokens") or 0
    )
    return {
        "workspace_id": workspace_id,
        "plan": plan,
        "period": period,
        "reset_at": reset_at,
        "trial_ends_at": trial_ends_at(billing),
        "trial_expired": trial_expired(billing),
        # One-time add-on purchases land here — a never-expiring balance drawn
        # down only once the plan's monthly allowance is exhausted.
        # "ai_usage_credits" dual-emits the same value as the legacy
        # "human_edit_tokens" key — see the meters block above for why.
        "wallet": {**_wallet(billing), "ai_usage_credits": _wallet(billing)["human_edit_tokens"]},
        "meters": {
            "computers": _meter(agent_auth.computer_count(workspace_id), limits["computers"]),
            "compile_credits": _meter(
                int(usage.get("compile_credits_used") or 0),
                limits["compile_credits"],
                reserved=reserved_compile,
            ),
            # "human_edit_tokens" is the legacy wire name for this meter, kept
            # so already-installed Build Studio builds (Electron, auto-updates
            # asynchronously) don't break between this deploy and their next
            # update. "ai_usage_credits" is the canonical name going forward —
            # same value, new name. TODO(remove human_edit_tokens key once
            # MIN_HOST-equivalent Electron floor no longer predates this): drop
            # the legacy key.
            "human_edit_tokens": _meter(human_edit_used, limits["human_edit_tokens"]),
            "ai_usage_credits": _meter(human_edit_used, limits["human_edit_tokens"]),
            # Line-item breakdown only — the Running AI (chat, list matching) draws from the
            # same pool/limit as human_edit above, it is not a separate quota. "limit"
            # here is always None (unlimited) precisely because it isn't
            # separately capped; ai_usage_credits is the real gate.
            "running_ai_tokens": _meter(running_ai_used, None),
        },
        # The capability ladder (docs/cost_model.md §2) — what this plan unlocks, not
        # just how much of it. Consumed by the pricing page and the dashboard nav.
        "capabilities": {
            "ops_tier": limits["ops_tier"],
            "compile_pool": limits["compile_pool"],
            # Whether a compile that exhausts the whole vision-anchor provider
            # pool degrades to keyword anchors instead of hard-stopping. Build
            # Studio fetches this once per compile (handlers/compile.py) and
            # applies it locally — the compiler itself is local-only, this is
            # just the cloud-controlled policy value for it. A local env var
            # (SKILL_VISION_ANCHOR_FALLBACK_ON_EXHAUSTION) remains as a fallback
            # for dev / when this fetch itself fails.
            #
            # Deliberately NOT plan-gated (defaults False on every plan above,
            # including Enterprise) — this is an ops reliability lever, not a
            # paid feature. Conxa can flip it for any workspace on any plan,
            # Free included, via entitlement_overrides at any time.
            "vision_fallback_on_exhaustion": limits["vision_fallback_on_exhaustion"],
            # Studio blurs every typed-into field (not just passwords) in the
            # video it sends to Pegasus. Off unless an entitlement override sets it.
            "blur_all_typed_values": bool(limits.get("blur_all_typed_values", False)),
            # Included in Business and Enterprise, or bought as an add-on. Nothing reads it yet: the training
            # step (docs/cost_model.md section 11) must obey it when it exists.
            "data_privacy": data_privacy(billing),
        },
        # Persistent workflow slot ledger — separate from the monthly
        # compile_credits meter above, which resets every period. This is what
        # a downgrade below the workspace's current published-workflow count
        # soft-locks against (see ensure_workflow_publishable).
        "workflow_lock": workflow_lock_status(principal),
    }


def reserve_compile_credit(
    principal: Principal,
    *,
    reservation_id: str,
    workflow_id: str = "",
    session_id: str = "",
) -> dict[str, Any]:
    if not reservation_id.strip():
        raise EntitlementError("invalid_reservation_id", 400)
    billing = billing_for(principal)
    if trial_expired(billing):
        raise EntitlementError("trial_expired", 402)
    limits = _limits_from_billing(billing)
    period, _reset_at = usage_window_for_billing(billing)
    workspace_id = principal.workspace_id
    with _locked_store(f"compile-reserve:{workspace_id}:{period}") as store:
        _expire_reservations(store, workspace_id, period)
        usage = _get_usage(store, workspace_id, period)
        existing = store.get(RESERVATION_NS, reservation_id)
        if isinstance(existing, dict):
            if existing.get("workspace_id") != workspace_id:
                raise EntitlementError("compile_reservation_conflict", 409)
            reserved_amount = _active_reserved_amount(store, workspace_id, period)
            remaining = _remaining_compile(limits["compile_credits"], usage, reserved_amount)
            return {
                "reservation_id": reservation_id,
                "status": str(existing.get("status") or "reserved"),
                "remaining_compile_credits": remaining,
            }
        reserved_amount = _active_reserved_amount(store, workspace_id, period)
        limit = limits["compile_credits"]
        funded_by_wallet = False
        if (
            settings.entitlements_enforce_compile
            and limit is not None
            and int(usage.get("compile_credits_used") or 0) + reserved_amount + 1 > int(limit)
        ):
            # Monthly allowance exhausted — fall back to the never-expiring
            # wallet bought via one-time add-on packs. The actual deduction
            # happens at commit time (see commit_compile_credit); here we only
            # check affordability so released/expired reservations need no refund.
            funded_by_wallet = _wallet(billing)["compile_credits"] >= 1
            if not funded_by_wallet:
                raise EntitlementError("compile_credit_limit_exceeded", 402)
        row = _reservation_defaults(
            reservation_id=reservation_id,
            workspace_id=workspace_id,
            period=period,
            workflow_id=workflow_id,
            session_id=session_id,
        )
        if funded_by_wallet:
            row["funded_by"] = "wallet"
        _set_reservation(store, row)
        remaining = _remaining_compile(limit, usage, reserved_amount + 1)
    return {
        "reservation_id": reservation_id,
        "status": "reserved",
        "remaining_compile_credits": remaining,
    }


def _remaining_compile(
    limit: int | None,
    usage: dict[str, Any],
    reserved_amount: int,
) -> int | None:
    if limit is None:
        return None
    return max(0, int(limit) - int(usage.get("compile_credits_used") or 0) - reserved_amount)


def commit_compile_credit(principal: Principal, reservation_id: str) -> dict[str, Any]:
    billing = billing_for(principal)
    limits = _limits_from_billing(billing)
    period, _reset_at = usage_window_for_billing(billing)
    workspace_id = principal.workspace_id
    with _locked_store(f"compile-commit:{workspace_id}:{period}") as store:
        _expire_reservations(store, workspace_id, period)
        usage = _get_usage(store, workspace_id, period)
        row = store.get(RESERVATION_NS, reservation_id)
        if not isinstance(row, dict) or row.get("workspace_id") != workspace_id:
            raise EntitlementError("compile_reservation_not_found", 404)
        status = str(row.get("status") or "")
        if status == "committed":
            return {"reservation_id": reservation_id, "status": "committed"}
        if status != "reserved":
            raise EntitlementError("compile_reservation_not_reserved", 409)
        usage["compile_credits_used"] = int(usage.get("compile_credits_used") or 0) + int(
            row.get("amount") or 0
        )
        _set_usage(store, usage)
        row["status"] = "committed"
        _set_reservation(store, row)
        if str(row.get("funded_by") or "") == "wallet":
            # Draw the wallet outside the usage-store lock — the reservation was
            # already affordability-checked at reserve time; floored at 0 inside
            # _spend_wallet so a concurrent race can't go negative.
            _spend_wallet(workspace_id, compile_credits=max(1, int(row.get("amount") or 0)))
        remaining = _remaining_compile(
            limits["compile_credits"],
            usage,
            _active_reserved_amount(store, workspace_id, period),
        )
    return {"reservation_id": reservation_id, "status": "committed", "remaining_compile_credits": remaining}


def refund_compile_credit(principal: Principal, reservation_id: str) -> dict[str, Any]:
    """Committed -> refunded: give back a compile credit already committed and spent
    when the compile aborted on an infrastructure failure (cloud LLM proxy
    unavailable, vision anchor exhaustion) rather than anything the user did.
    The credit is committed before any LLM call (handlers/compile.py) so an
    infra failure otherwise burns it for nothing — deliberately narrow: call
    this only for infra-class aborts (CloudUnreachable/ProxyUnavailable/
    VisionAnchorGenerationError), never for a content/user error, or a partial
    refund policy becomes a free-compile lever.

    Uses the same lock key as commit_compile_credit — both mutate this period's
    usage["compile_credits_used"], so they need to serialize against each other."""
    billing = billing_for(principal)
    period, _reset_at = usage_window_for_billing(billing)
    workspace_id = principal.workspace_id
    with _locked_store(f"compile-commit:{workspace_id}:{period}") as store:
        row = store.get(RESERVATION_NS, reservation_id)
        if not isinstance(row, dict) or row.get("workspace_id") != workspace_id:
            raise EntitlementError("compile_reservation_not_found", 404)
        status = str(row.get("status") or "")
        if status == "refunded":
            return {"reservation_id": reservation_id, "status": "refunded"}
        if status != "committed":
            raise EntitlementError("compile_reservation_not_committed", 409)
        amount = max(1, int(row.get("amount") or 0))
        usage = _get_usage(store, workspace_id, period)
        usage["compile_credits_used"] = max(0, int(usage.get("compile_credits_used") or 0) - amount)
        _set_usage(store, usage)
        row["status"] = "refunded"
        _set_reservation(store, row)
        funded_by_wallet = str(row.get("funded_by") or "") == "wallet"
    if funded_by_wallet:
        # Outside the usage-store lock, mirroring commit_compile_credit's own
        # _spend_wallet call — the wallet is its own atomic unit.
        grant_credit_wallet(workspace_id, compile_credits=amount)
    return {"reservation_id": reservation_id, "status": "refunded"}


def release_compile_credit(principal: Principal, reservation_id: str) -> dict[str, Any]:
    billing = billing_for(principal)
    period, _reset_at = usage_window_for_billing(billing)
    workspace_id = principal.workspace_id
    with _locked_store(f"compile-release:{workspace_id}:{period}") as store:
        row = store.get(RESERVATION_NS, reservation_id)
        if not isinstance(row, dict) or row.get("workspace_id") != workspace_id:
            raise EntitlementError("compile_reservation_not_found", 404)
        status = str(row.get("status") or "")
        if status == "reserved":
            row["status"] = "released"
            _set_reservation(store, row)
            status = "released"
    return {"reservation_id": reservation_id, "status": status}


def _workflow_key(workspace_id: str, workflow_id: str) -> str:
    return f"{workspace_id}:{workflow_id}"


def _reconcile_workflow_locks(
    store: _FileKvStore | _SqlKvStore, workspace_id: str, limit: int | None
) -> list[dict[str, Any]]:
    """Keep the ``limit`` most-recently-published workflows active and lock the
    rest, oldest first. Re-run on every read so a plan change — upgrade,
    downgrade, or an admin override — takes effect on its own, without a
    separate downgrade migration step (the Pro→Starter soft-lock story,
    docs/cost_model.md §2)."""
    rows = [
        row
        for row in store.list(WORKFLOW_NS, workspace_id)
        if isinstance(row, dict) and row.get("workspace_id") == workspace_id
    ]
    # created_at is second-resolution (_iso truncates microseconds for display),
    # so two workflows published in the same request — the common case, e.g.
    # `_publish(..., ["wf1", "wf2"])` — routinely tie on it. Break ties with
    # created_at_ns (nanosecond, sort-only, never shown) so lock order doesn't
    # depend on incidental KV-store enumeration order. Legacy rows written
    # before this field existed sort as 0 — they're already locked/unlocked
    # from a prior reconcile pass, so a stable placement here doesn't matter.
    rows.sort(key=lambda r: (str(r.get("created_at") or ""), r.get("created_at_ns") or 0))
    cutoff = max(0, len(rows) - int(limit)) if limit is not None else 0
    for index, row in enumerate(rows):
        should_lock = index < cutoff
        if bool(row.get("locked")) != should_lock:
            row["locked"] = should_lock
            store.set(
                WORKFLOW_NS,
                _workflow_key(workspace_id, str(row.get("workflow_id") or "")),
                row,
            )
    rows.sort(key=lambda r: (str(r.get("created_at") or ""), r.get("created_at_ns") or 0), reverse=True)
    return rows


def record_published_workflow(workspace_id: str, workflow_id: str) -> None:
    """Durable ledger entry for a published workflow. Unlike the monthly
    compile-credit meter this never resets, so a downgrade later has
    something stable to soft-lock the oldest excess against."""
    workflow_id = str(workflow_id or "").strip()
    if not workflow_id:
        return
    key = _workflow_key(workspace_id, workflow_id)
    with _locked_store(f"workflow-ledger:{workspace_id}") as store:
        if isinstance(store.get(WORKFLOW_NS, key), dict):
            return
        store.set(
            WORKFLOW_NS,
            key,
            {
                "workspace_id": workspace_id,
                "workflow_id": workflow_id,
                "created_at": _iso(_now()),
                "created_at_ns": time.time_ns(),
                "locked": False,
            },
        )


def ensure_workflow_publishable(principal: Principal, workflow_ids: list[str]) -> None:
    """Publish-time gate: a plan's compile-credit number doubles as the max
    number of workflows a workspace may keep active at once (docs/cost_model.md §2).
    Republishing an already-active workflow (a new version) is always allowed;
    a locked workflow must wait for an upgrade to free room — there's no
    delete-to-free-a-slot flow yet; a brand-new workflow is blocked once the
    workspace is already at its cap."""
    billing = billing_for(principal)
    limits = _limits_from_billing(billing)
    limit = limits["compile_credits"]
    if limit is None or not settings.entitlements_enforce_compile:
        return
    workspace_id = principal.workspace_id
    with _locked_store(f"workflow-ledger:{workspace_id}") as store:
        rows = _reconcile_workflow_locks(store, workspace_id, limit)
        active = sum(1 for row in rows if not row.get("locked"))
        known = {
            str(row.get("workflow_id") or ""): row for row in rows
        }
        for raw_workflow_id in workflow_ids:
            workflow_id = str(raw_workflow_id or "").strip()
            if not workflow_id:
                continue
            existing = known.get(workflow_id)
            if existing is None:
                if active >= int(limit):
                    raise EntitlementError("workflow_limit_exceeded", 402)
                active += 1
            elif existing.get("locked"):
                raise EntitlementError("workflow_locked", 402)


def workflow_lock_status(principal: Principal) -> dict[str, Any]:
    """Dashboard view of the workflow ledger: active/locked counts plus the
    per-workflow rows, newest first — what a "300 workflows locked, upgrade to
    reactivate" banner reads from."""
    limits = _limits_from_billing(billing_for(principal))
    limit = limits["compile_credits"]
    workspace_id = principal.workspace_id
    with _locked_store(f"workflow-ledger:{workspace_id}") as store:
        rows = _reconcile_workflow_locks(store, workspace_id, limit)
    locked = sum(1 for row in rows if row.get("locked"))
    return {"limit": limit, "active": len(rows) - locked, "locked": locked, "workflows": rows}


def _record_llm_usage_for_workspace(
    workspace_id: str,
    billing: dict[str, Any],
    *,
    usage_class: str,
    input_tokens: int,
    output_tokens: int,
) -> dict[str, Any]:
    limits = _limits_from_billing(billing)
    period, _reset_at = usage_window_for_billing(billing)
    requested_class = usage_class
    usage_class = normalize_usage_class(usage_class)
    with _locked_store(f"llm-usage:{workspace_id}:{period}") as store:
        usage = _get_usage(store, workspace_id, period)
        if usage_class in _POOL_USAGE_CLASSES:
            # ai_credits and running_ai share one pool/quota/wallet — the
            # gate below checks their combined total; only the per-class
            # counter fields below are kept separate, for reporting.
            used = _combined_pool_used(usage)
            limit = limits["human_edit_tokens"]
            incoming = max(0, int(input_tokens)) + max(0, int(output_tokens))
            if settings.entitlements_enforce_human_edit and limit is not None and used >= int(limit):
                # Monthly pool exhausted — draw from the never-expiring wallet
                # (one-time add-on purchases) when it can cover this request.
                if not _spend_wallet(workspace_id, human_edit_tokens=incoming):
                    raise EntitlementError(pool_exceeded_code(requested_class), 402)
            usage[f"{usage_class}_input_tokens"] = int(usage.get(f"{usage_class}_input_tokens") or 0) + max(
                0, int(input_tokens)
            )
            usage[f"{usage_class}_output_tokens"] = int(usage.get(f"{usage_class}_output_tokens") or 0) + max(
                0, int(output_tokens)
            )
            usage[f"{usage_class}_requests"] = int(usage.get(f"{usage_class}_requests") or 0) + 1
        else:
            usage["compile_input_tokens"] = int(usage.get("compile_input_tokens") or 0) + max(
                0, int(input_tokens)
            )
            usage["compile_output_tokens"] = int(usage.get("compile_output_tokens") or 0) + max(
                0, int(output_tokens)
            )
            usage["compile_requests"] = int(usage.get("compile_requests") or 0) + 1
        _set_usage(store, usage)
    return usage


def record_llm_usage(
    principal: Principal,
    *,
    usage_class: str,
    input_tokens: int,
    output_tokens: int,
) -> dict[str, Any]:
    usage_class = str(usage_class or "compile").strip()
    if usage_class not in ALLOWED_USAGE_CLASSES:
        raise EntitlementError("invalid_usage_class", 400)
    billing = billing_for(principal)
    return _record_llm_usage_for_workspace(
        principal.workspace_id,
        billing,
        usage_class=usage_class,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
    )


def record_running_ai_usage(workspace_id: str, *, input_tokens: int, output_tokens: int) -> dict[str, Any]:
    """Debits the Running AI's usage (chat, reading a list) against the workspace's shared
    AI credits pool. Meters as usage_class="running_ai": same pool, same wallet fallback,
    same lock key as the building path, tracked as its own line item (see _combined_pool_used)."""
    billing = billing_for_workspace(workspace_id)
    return _record_llm_usage_for_workspace(
        workspace_id,
        billing,
        usage_class="running_ai",
        input_tokens=input_tokens,
        output_tokens=output_tokens,
    )


def _ensure_human_edit_available_for_billing(
    billing: dict[str, Any], workspace_id: str, estimated_tokens: int = 0, usage_class: str = "ai_credits"
) -> None:
    limits = _limits_from_billing(billing)
    limit = limits["human_edit_tokens"]
    if limit is None:
        return
    period, _reset_at = usage_window_for_billing(billing)
    with _locked_store(f"human-edit-check:{workspace_id}:{period}") as store:
        usage = _get_usage(store, workspace_id, period)
    used = _combined_pool_used(usage)
    if settings.entitlements_enforce_human_edit and used >= int(limit):
        # Wallet fallback mirrors record_llm_usage — a positive never-expiring
        # balance keeps the AI Usage Credits pool open past the monthly
        # allowance.
        if _wallet(billing)["human_edit_tokens"] <= 0:
            raise EntitlementError(pool_exceeded_code(usage_class), 402)


def ensure_ai_credits_available(
    principal: Principal, *, estimated_tokens: int = 0, usage_class: str = "ai_credits"
) -> None:
    billing = billing_for(principal)
    _ensure_human_edit_available_for_billing(billing, principal.workspace_id, estimated_tokens, usage_class)


# Pre-CLOUD-25 name, kept so existing imports and tests keep working.
ensure_human_edit_available = ensure_ai_credits_available


def ensure_running_ai_available(workspace_id: str, *, estimated_tokens: int = 0) -> None:
    """Pre-flight pool check for the Running AI, scoped to the workspace id."""
    billing = billing_for_workspace(workspace_id)
    _ensure_human_edit_available_for_billing(billing, workspace_id, estimated_tokens, "running_ai")
