"""The admin's website: computers, fleet health, fixes, groups, impact and the company sign-up form.

Every route here is admin-only (``require_admin``): a token with a ``client_id`` is never admin.
"""

from __future__ import annotations

import time
import uuid
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator, model_validator
from conxa_core.db import db_list

from app.api.skillpack_storage import get_known_group, group_status, list_known_groups, save_known_group
from app.api.deps import current_principal, entitlement_http_error
from app.services.entitlements import EntitlementError
from conxa_core.slugs import name_key
from conxa_core.storage.skill_pack_store import get_or_create_skill_pack, get_skill_pack
from conxa_core.workspace import workspace_dir_slug
from app.api.release_routes import reject_version, release_version, rollback_version
from app.services import access, agent_auth, fixes, fleet
from app.services.rbac import require_admin
from app.services.saas import Principal, add_audit_event

router = APIRouter(tags=["admin"])

def _admin(request: Request) -> Principal:
    principal = current_principal(request)
    require_admin(principal)
    return principal


# ── Computers (one computer = one install_id) ───────────────────────────────


@router.get("/computers")
def get_computers(request: Request) -> dict[str, Any]:
    principal = _admin(request)
    ws = principal.workspace_id
    return {"computers": fleet.computer_rows(ws), "used": agent_auth.computer_count(ws),
            "limit": access.limits_for(ws).get("computers")}


@router.post("/computers/{computer_id}/sign-out")
def post_computer_sign_out(computer_id: str, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    ws = principal.workspace_id
    if not any(r["computer_id"] == computer_id for r in fleet.computer_rows(ws)):
        raise HTTPException(status_code=404, detail="computer_not_found")
    agent_auth.sign_out_computer(ws, computer_id)
    add_audit_event(principal, "computer_signed_out", resource_type="computer", resource_id=computer_id,
                    metadata={"install_id": computer_id})
    return next(r for r in fleet.computer_rows(ws) if r["computer_id"] == computer_id)


# ── Company sign-up form (the caller has no company yet, so not require_admin) ──


class OnboardingBody(BaseModel):
    company_name: str = Field(..., max_length=80)
    first_name: str = Field(..., max_length=60)
    last_name: str = Field(..., max_length=60)
    phone: str = Field(..., pattern=r"^\+[1-9]\d{6,14}$")
    position: Literal["owner", "director", "finance_head", "manager", "it_ops", "other"]
    position_other: str = Field(default="", max_length=60)

    @field_validator("company_name", "first_name", "last_name", "position_other", mode="before")
    @classmethod
    def _strip(cls, v: Any) -> Any:
        return v.strip() if isinstance(v, str) else v

    @model_validator(mode="after")
    def _filled(self) -> "OnboardingBody":
        if not (self.company_name and self.first_name and self.last_name):
            raise ValueError("blank")
        if self.position == "other" and not self.position_other:
            raise ValueError("position_other")
        return self


@router.post("/onboarding")
def post_onboarding(body: OnboardingBody, request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    if principal.auth_provider != "clerk" or principal.client != "dashboard":
        raise HTTPException(status_code=403, detail="admin_role_required")
    try:
        return access.create_company(principal, body.model_dump())
    except EntitlementError as exc:
        raise entitlement_http_error(exc) from exc


# ── Groups: made, renamed and deleted only by the admin, on the website ─────


class GroupNameBody(BaseModel):
    name: str = Field(..., max_length=60)


def _checked_name(slug: str, raw: str, *, own_id: str = "") -> str:
    name = " ".join(raw.split())
    if not name:
        raise HTTPException(status_code=400, detail="group_name_required")
    for g in list_known_groups(slug):
        if g.get("group_id") != own_id and group_status(g) != "deleted" and name_key(g.get("group_name", "")) == name_key(name):
            raise HTTPException(status_code=409, detail="group_name_taken")
    return name


@router.post("/groups")
def post_group(body: GroupNameBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    slug = workspace_dir_slug(principal.workspace_id)
    name = _checked_name(slug, body.name)
    if get_skill_pack(principal.workspace_id) is None:
        get_or_create_skill_pack(principal.workspace_id, display_name=principal.workspace_name or slug)
    group_id = str(uuid.uuid4())
    save_known_group({"slug": slug, "group_id": group_id, "group_name": name, "status": "approved",
                      "created_at": time.time(), "submitted_by": principal.user_id})
    add_audit_event(principal, "group_created", resource_type="group", resource_id=group_id, metadata={"name": name})
    return {"group_id": group_id, "name": name}


@router.patch("/groups/{group_id}")
def patch_group(group_id: str, body: GroupNameBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    slug = workspace_dir_slug(principal.workspace_id)
    row = get_known_group(slug, group_id)
    if row is None:
        raise HTTPException(status_code=404, detail="group_not_found")
    if group_status(row) == "deleted":
        raise HTTPException(status_code=410, detail="group_deleted")
    name = _checked_name(slug, body.name, own_id=group_id)
    old = row.get("group_name", "")
    row = {**row, "group_name": name}
    row.pop("pending_name", None)
    save_known_group(row)
    add_audit_event(principal, "group_renamed", resource_type="group", resource_id=group_id, metadata={"from": old, "to": name})
    return {"group_id": group_id, "name": name}


# ── AI fixes: the admin's Deploy / Undo / Reject / Not now ──────────────────


class FixActionBody(BaseModel):
    reason: str = Field(default="", max_length=300)


def _fix_row(principal: Principal, fix_id: str) -> tuple[str, str, str, dict[str, Any]]:
    slug = workspace_dir_slug(principal.workspace_id)
    skill, version = fixes.parse(fix_id)
    card = fixes.get(principal, fix_id, with_records=False)
    return slug, skill, version, card


@router.get("/fixes")
def get_fixes(request: Request, status: Literal["waiting", "history"] = "waiting", workflow: str = "", group: str = "",
              outcome: str = "", range: str = "") -> dict[str, Any]:  # noqa: A002
    principal = _admin(request)
    return fixes.list_fixes(principal, status=status, workflow=workflow, group=group, outcome_filter=outcome, range_value=range)


@router.get("/fixes/{fix_id}")
def get_fix(fix_id: str, request: Request) -> dict[str, Any]:
    return fixes.get(_admin(request), fix_id)


@router.post("/fixes/{fix_id}/deploy")
def post_fix_deploy(fix_id: str, body: FixActionBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    slug, skill, version, _card = _fix_row(principal, fix_id)
    release_version(principal, slug, skill, version, reason=body.reason)
    return fixes.get(principal, fix_id)


@router.post("/fixes/{fix_id}/undo")
def post_fix_undo(fix_id: str, body: FixActionBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    slug, skill, version, card = _fix_row(principal, fix_id)
    full = fixes.get(principal, fix_id)
    if not full["can_undo"]:
        raise HTTPException(status_code=409, detail="fix_cannot_be_undone")
    rollback_version(principal, slug, skill, full["base_version"], reason=body.reason)
    return fixes.get(principal, fix_id)


@router.post("/fixes/{fix_id}/reject")
def post_fix_reject(fix_id: str, body: FixActionBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    slug, skill, version, _card = _fix_row(principal, fix_id)
    reject_version(principal, slug, skill, version, body.reason)
    return fixes.get(principal, fix_id)


@router.post("/fixes/{fix_id}/snooze")
def post_fix_snooze(fix_id: str, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return fixes.snooze(principal, fix_id)


# ── Fleet health ────────────────────────────────────────────────────────────


@router.get("/dashboard/fleet")
def get_dashboard_fleet(request: Request, range: str = "7d") -> dict[str, Any]:  # noqa: A002
    return fleet.fleet(_admin(request), range)


@router.get("/dashboard/attention")
def get_dashboard_attention(request: Request, range: str = "7d", counts_only: int = 0) -> dict[str, Any]:  # noqa: A002
    return fleet.attention(_admin(request), range, bool(counts_only))


@router.get("/groups/summary")
def get_groups_summary(request: Request, range: str = "7d") -> dict[str, Any]:  # noqa: A002
    return fleet.group_summary(_admin(request), range)


@router.get("/impact")
def get_impact(request: Request, range: str = "30d") -> dict[str, Any]:  # noqa: A002
    from app.services import tracking_analytics

    return tracking_analytics.impact(_admin(request), range)
