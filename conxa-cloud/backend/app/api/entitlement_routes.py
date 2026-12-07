"""Current entitlement meters and compile-credit reservation endpoints."""

from __future__ import annotations

import logging
import time
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, Field

from app.api.deps import check_builder, current_principal, entitlement_http_error
from app.api.updates_routes import _require_admin
from app.services import access, usage_reports
from app.services.entitlements import (
    _limits_from_billing,
    commit_compile_credit,
    current_entitlements,
    refund_compile_credit,
    release_compile_credit,
    reserve_compile_credit,
)
from app.services.rbac import require_admin
from app.services.saas import (
    upsert_billing,
    workspace_ids_for_email,
)

router = APIRouter(tags=["entitlements"])
logger = logging.getLogger(__name__)
_ASSIGNABLE_PLANS = {"free", "starter", "company", "pro", "enterprise"}


class ReserveCompileBody(BaseModel):
    reservation_id: str = Field(..., min_length=1, max_length=256)
    workflow_id: str = Field(default="", max_length=128)
    session_id: str = Field(default="", max_length=128)
    group_id: str = Field(default="", max_length=64)


class ReservationBody(BaseModel):
    reservation_id: str = Field(..., min_length=1, max_length=256)


class AssignPlanBody(BaseModel):
    workspace_id: str | None = Field(default=None, min_length=1, max_length=256)
    email: str | None = Field(default=None, min_length=1, max_length=320)
    plan: str = Field(..., min_length=1, max_length=32)
    duration_days: int | None = Field(default=None, gt=0, le=3650)
    # Per-customer limits (e.g. {"computers": 99}), stored as-is and validated per key when
    # read. Replaces any earlier overrides; {} clears them; omitted leaves them alone.
    entitlement_overrides: dict[str, Any] | None = None


def _who(principal: Any) -> str:
    if access.is_local(principal):
        return principal.user_id
    return access.email_for(principal) or principal.user_id


# ── usage reports ───────────────────────────────────────────────────────────


@router.get("/usage/breakdown")
def get_usage_breakdown(request: Request, by: str = "user", period: str = "") -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    if by not in ("user", "group", "workflow", "channel"):
        raise HTTPException(status_code=400, detail="invalid_breakdown")
    return usage_reports.breakdown(principal.workspace_id, by, period or None)


@router.get("/usage/compiles")
def get_usage_compiles(request: Request, workflow_id: str = "", group_id: str = "", who: str = "") -> dict[str, Any]:
    """What each compile used: video, screenshot and text tokens. A Builder sees their own."""
    principal = current_principal(request)
    if not access.is_admin(principal):
        check_builder(principal)
        who = _who(principal)
    return {"compiles": usage_reports.compiles(principal.workspace_id, workflow_id=workflow_id, group_id=group_id, who=who)}


@router.get("/usage/me")
def get_my_usage(request: Request) -> dict[str, Any]:
    """What this one person has used this period: finished builds and AI credits (tokens). Never the company's total."""
    from datetime import datetime

    from app.services.entitlements import _months_before, usage_window_for_billing
    from app.services.saas import billing_for_workspace

    principal = current_principal(request)
    who = _who(principal)
    period, reset_at = usage_window_for_billing(billing_for_workspace(principal.workspace_id))
    start = _months_before(datetime.fromisoformat(reset_at.replace("Z", "+00:00")), 1).timestamp()
    builds = [
        c for c in usage_reports.compiles(principal.workspace_id, who=who, limit=100_000)
        if c.get("outcome") == "commit" and float(c.get("started_at") or 0) >= start
    ]
    by_channel = usage_reports.person_usage(principal.workspace_id, who, period).get("by_channel") or {}
    return {
        "period": period,
        "reset_at": reset_at,
        "builds_used": len(builds),
        "ai_credits_used": sum(int(v) for k, v in by_channel.items() if k != "compile"),
    }


@router.get("/usage/compiles/{compile_id}")
def get_usage_compile(compile_id: str, request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    check_builder(principal)
    row = usage_reports.get_compile(principal.workspace_id, compile_id)
    if row is None or (not access.is_admin(principal) and row.get("who") != _who(principal)):
        raise HTTPException(status_code=404, detail="compile_not_found")
    return row


@router.get("/entitlements/current")
def get_current_entitlements(request: Request) -> dict[str, Any]:
    try:
        return current_entitlements(current_principal(request))
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc


@router.post("/usage/compile/reserve")
def post_compile_reserve(body: ReserveCompileBody, request: Request) -> dict[str, Any]:
    try:
        principal = current_principal(request)
        access.require_builder(principal)
        if body.group_id:
            access.require_group_perm(principal, body.group_id, "edit")
        out = reserve_compile_credit(
            principal,
            reservation_id=body.reservation_id,
            workflow_id=body.workflow_id,
            session_id=body.session_id,
        )
        usage_reports.start_compile(
            principal.workspace_id, body.reservation_id, who=_who(principal),
            workflow_id=body.workflow_id, group_id=body.group_id, session_id=body.session_id,
        )
        return out
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc


@router.post("/usage/compile/commit")
def post_compile_commit(body: ReservationBody, request: Request) -> dict[str, Any]:
    try:
        principal = current_principal(request)
        out = commit_compile_credit(principal, body.reservation_id)
        usage_reports.finish_compile(principal.workspace_id, body.reservation_id, "commit")
        return out
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc


@router.post("/usage/compile/release")
def post_compile_release(body: ReservationBody, request: Request) -> dict[str, Any]:
    try:
        principal = current_principal(request)
        out = release_compile_credit(principal, body.reservation_id)
        usage_reports.finish_compile(principal.workspace_id, body.reservation_id, "release")
        return out
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc


@router.post("/usage/compile/refund")
def post_compile_refund(body: ReservationBody, request: Request) -> dict[str, Any]:
    """Refund a *committed* reservation whose compile then aborted on an
    infrastructure failure (cloud LLM proxy unavailable, vision anchor
    exhaustion) — see refund_compile_credit's docstring for why this is
    deliberately narrower than release (which only handles reserved ->
    released, before any credit was ever spent)."""
    try:
        principal = current_principal(request)
        out = refund_compile_credit(principal, body.reservation_id)
        usage_reports.finish_compile(principal.workspace_id, body.reservation_id, "refund")
        return out
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc


@router.post("/entitlements/admin/billing")
def post_assign_plan(body: AssignPlanBody, authorization: str = Header(default="")) -> dict[str, Any]:
    """Admin-only (Bearer CONXA_ADMIN_TOKEN). Manually sets a workspace's plan —
    for comps, sales demos, or support fixes outside the normal Cashfree
    checkout/webhook flow (see cashfree_routes.py). Bypasses payment; the
    caller is trusted to have a real reason.

    ``duration_days``, if given, time-boxes the grant: entitlements.normalize_plan
    reverts the workspace to "free" once ``plan_expires_at`` passes, with no
    downgrade job needed. Omit it for a permanent grant (also clears any prior
    expiry when re-assigning a workspace that previously had a timed grant).

    Pass either ``workspace_id`` directly or ``email`` — the customer's login
    email, resolved to a workspace_id via every user we've seen sign in with
    it. ``email`` only works once they've signed into the dashboard at least
    once, and 409s (with the candidate workspace_ids) if it's ambiguous
    across more than one workspace."""
    _require_admin(authorization)
    plan = body.plan.strip().lower()
    if plan not in _ASSIGNABLE_PLANS:
        raise HTTPException(status_code=400, detail=f"unknown_plan: must be one of {sorted(_ASSIGNABLE_PLANS)}")

    workspace_id = (body.workspace_id or "").strip()
    if not workspace_id:
        if not body.email:
            raise HTTPException(status_code=400, detail="workspace_id or email required")
        matches = workspace_ids_for_email(body.email)
        if not matches:
            raise HTTPException(status_code=404, detail=f"no workspace found for {body.email}")
        if len(matches) > 1:
            raise HTTPException(
                status_code=409,
                detail=f"{body.email} belongs to multiple workspaces, pass workspace_id: {matches}",
            )
        workspace_id = matches[0]

    expires_at = int(time.time() + body.duration_days * 86400) if body.duration_days else None
    patch: dict[str, Any] = {"plan": plan, "status": "active", "plan_expires_at": expires_at}
    if body.entitlement_overrides is not None:
        patch["entitlement_overrides"] = body.entitlement_overrides
    billing = upsert_billing(workspace_id, patch)
    return {
        "workspace_id": workspace_id,
        "plan": plan,
        "expires_at": expires_at,
        "limits": _limits_from_billing(billing),
        "billing": billing,
    }
