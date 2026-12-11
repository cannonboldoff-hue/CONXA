"""SaaS product API: identity, workspaces, dashboard, billing, releases, audit."""

from __future__ import annotations

import re
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from conxa_core.config import settings
from app.api.deps import current_principal, entitlement_http_error
from app.services import access
from app.services.entitlements import normalize_plan
from app.services.entitlements import ensure_ops_tier
from app.services.rbac import require_admin
from app.services.saas import (
    Principal,
    audit_month,
    billing_for,
    dashboard_for,
    ensure_principal,
    older_audit_month,
    release_for,
    update_release,
    usage_for,
)
from conxa_core.storage.skill_packages import bundle_root_dir

router = APIRouter(tags=["product"])


class ReleasePatchBody(BaseModel):
    state: str | None = Field(default=None, pattern="^(draft|published|archived)$")
    version: str | None = Field(default=None, min_length=1, max_length=64)
    release_notes: str | None = Field(default=None, max_length=20_000)


def _require_bundle(bundle_slug: str) -> None:
    root = bundle_root_dir(bundle_slug)
    if root is None or not root.is_dir():
        raise HTTPException(status_code=404, detail="package_bundle_not_found")


@router.get("/me")
def get_me(principal: Principal = Depends(current_principal)) -> dict[str, Any]:
    """Who is signed in (dashboard) and what they may do here (Build Studio)."""
    return {
        # One route for both: a second `/me` is silently shadowed by whichever registers first.
        **access.me(principal),
        # A dashboard sign-in token carries no address; the roster lookup knows it (BUG-018).
        "user": {**principal.public_user(),
                 "email": principal.email or (None if access.is_local(principal) else access.email_for(principal) or None)},
        "workspace": principal.public_workspace(),
        "auth_required": settings.auth_required,
        "identity_source": principal.identity_source,
        "proxy_identity_trusted": principal.proxy_identity_trusted,
        "proxy_identity_status": principal.proxy_identity_status,
        "clerk_secret_key_configured": bool(settings.clerk_secret_key.strip()),
    }


@router.get("/workspaces/current")
def get_current_workspace(principal: Principal = Depends(current_principal)) -> dict[str, Any]:
    return {"workspace": principal.public_workspace()}


@router.get("/dashboard")
def get_dashboard(principal: Principal = Depends(current_principal)) -> dict[str, Any]:
    return dashboard_for(principal)


@router.get("/usage")
def get_usage(principal: Principal = Depends(current_principal)) -> dict[str, Any]:
    return usage_for(principal)


@router.get("/billing/subscription")
def get_subscription(principal: Principal = Depends(current_principal)) -> dict[str, Any]:
    billing = billing_for(principal)
    if billing.get("cancel_at_period_end") and normalize_plan(billing) == "free":  # the paid period is over
        billing = {**billing, "plan": "free", "status": "inactive", "cancel_at_period_end": False}
    return {"subscription": billing}


@router.patch("/packages/bundles/{bundle_slug}/release")
def patch_bundle_release(
    bundle_slug: str,
    body: ReleasePatchBody,
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    require_admin(principal)
    _require_bundle(bundle_slug)
    patch = body.model_dump(exclude_none=True)
    if patch.get("state") == "published":
        patch.setdefault("published_by", principal.user_id)
        patch.setdefault("published_at", time.time())
        patch.setdefault("archived_at", None)
    if patch.get("state") == "archived":
        patch.setdefault("archived_at", time.time())
    release = update_release(principal, bundle_slug, patch)
    return {"release": release}


@router.get("/packages/bundles/{bundle_slug}/release")
def get_bundle_release(
    bundle_slug: str,
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    _require_bundle(bundle_slug)
    return {"release": release_for(principal, bundle_slug)}


@router.get("/audit-events")
def list_audit_events(
    limit: int = 100,
    person: str = "",
    workflow: str = "",
    outcome: str = "",
    since: float = 0,
    until: float = 0,
    month: str = "",
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Audit log visibility is a "basic"+ ops_tier capability — Free has none,
    Starter gets read-only, Pro/Enterprise get full (export is a documented
    follow-up, see TODO.md; there's no separate export endpoint to gate yet).
    There is no route that edits or removes an entry."""
    require_admin(principal)
    try:
        ensure_ops_tier(principal, "basic")
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc
    people = [p for p in access.list_people(principal.workspace_id) if p.get("user_id")]
    names = {p["user_id"]: p["email"] for p in people}
    full_names = {p["user_id"]: str(p.get("name") or "").strip() for p in people}   # shown beside the email (BUG-09)
    wanted_action = {"ok": "run_ok", "failed": "run_failed"}.get(outcome)
    # A run's one end line is either the runtime's (run_ok / run_failed) or the computer's (run_finished with a result).
    wanted_result = {"ok": "ok", "failed": "failed"}.get(outcome)
    needle, flow = person.strip().lower(), workflow.strip().lower()

    def matches(e: dict[str, Any]) -> bool:
        meta = e.get("metadata") or {}
        at = float(e.get("created_at") or 0)
        return (
            (not outcome or e.get("action") == wanted_action
             or (e.get("action") == "run_finished" and meta.get("result") == wanted_result))
            and (not needle or needle in f"{e.get('actor')} {e.get('user_id')}".lower())
            and (not flow or flow in f"{e.get('resource_id')} {meta.get('skill_slug')} {meta.get('workflow_id')}".lower())
            and (not since or at >= since)
            and (not until or at <= until)
        )

    # The trail is read a month at a time, newest first, until enough entries match: an old workspace never
    # loads years of history to show its latest hundred. ``older_month`` is what "Show older" asks for next.
    if month and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise HTTPException(status_code=400, detail="invalid_month")
    ensure_principal(principal)
    cap = max(1, min(limit, 500))
    current = month or time.strftime("%Y-%m", time.gmtime())
    found: list[dict[str, Any]] = []
    while True:
        found += [e for e in ({**e, "actor": e.get("actor") or names.get(e.get("user_id")) or e.get("user_id"),
                               **({"actor_name": full_names[e.get("user_id")]} if full_names.get(e.get("user_id")) else {})}
                              for e in audit_month(principal.workspace_id, current)) if matches(e)]
        older = older_audit_month(principal.workspace_id, current)
        if month or older is None or len(found) >= cap:
            return {"audit_events": found[:cap], "month": current, "older_month": older}
        current = older

