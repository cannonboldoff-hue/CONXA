"""People, roles, group permissions, and computer sign-in.

Admin routes need the dashboard (``require_admin``). ``/me`` lives in ``product_routes``.
"""

from __future__ import annotations

import time
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.db import db_get
from conxa_core.sync_paths import DEFAULT_GENERATION, sync_delta_path
from conxa_core.workspace import workspace_dir_slug

from app.api import publish_routes
from app.api.deps import current_principal, entitlement_http_error
from app.services.saas import add_audit_event
from app.services import access, agent_auth
from conxa_core.config import settings
from app.services import notices
from app.services.entitlements import EntitlementError, _locked_store, plan_status
from app.services.rbac import require_admin
from app.services.saas import Principal

router = APIRouter(tags=["people"])


class PersonBody(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    first_name: str = Field(..., min_length=1, max_length=60)
    last_name: str = Field(..., min_length=1, max_length=60)
    run_groups: list[str] = Field(default_factory=list, max_length=200)
    build_groups: list[str] = Field(default_factory=list, max_length=200)
    confirm_text: str = Field(default="", max_length=500)
    admin: bool = False   # a co-admin: no groups, they hold every group


class RemoveAdminBody(BaseModel):
    run_groups: list[str] = Field(default_factory=list, max_length=200)
    build_groups: list[str] = Field(default_factory=list, max_length=200)
    confirm_text: str = Field(default="", max_length=500)


class PersonPatch(BaseModel):
    name: str | None = Field(default=None, max_length=128)
    run_groups: list[str] | None = Field(default=None, max_length=200)
    build_groups: list[str] | None = Field(default=None, max_length=200)
    confirm_text: str | None = Field(default=None, max_length=500)
    ai_monthly_limit: int | None = Field(default=None, ge=0)
    channel_limits: dict[str, int | None] | None = None


class RevokeBody(BaseModel):
    confirm_text: str = Field(default="", max_length=500)


class MemberRoleBody(BaseModel):
    role: Literal["run", "build", "none"]
    confirm_text: str = Field(default="", max_length=500)


class ReassignBody(BaseModel):
    to_email: str = Field(..., min_length=3, max_length=320)


class GroupAccessBody(BaseModel):
    members: dict[str, list[str]] = Field(default_factory=dict)


class AccessSettingsBody(BaseModel):
    channel_limits: dict[str, int | None] | None = None


class ComputerSignInBody(BaseModel):
    install_id: str = Field(..., min_length=1, max_length=96)
    device_name: str = Field(default="", max_length=128)


def _admin(request: Request) -> Principal:
    principal = current_principal(request)
    require_admin(principal)
    access.ensure_migrated(principal.workspace_id, principal)
    return principal


def _run(fn: Any, *args: Any, **kwargs: Any) -> Any:
    try:
        return fn(*args, **kwargs)
    except EntitlementError as exc:
        raise entitlement_http_error(exc) from exc


@router.get("/people")
def get_people(request: Request, status: Literal["invited", "active"] | None = None) -> dict[str, Any]:
    principal = _admin(request)
    ws = principal.workspace_id
    if access.person_for(principal) is None:
        access._seat_admin(principal, None)   # the admin's own row is always on the list
    rows = [p for p in access.list_people(ws) if p["status"] != "revoked" and (status is None or p["status"] == status)]
    rows.sort(key=lambda p: (not p.get("org_admin"), str(p["email"])))   # the admin comes first
    return {"people": [access.person_view(ws, p) for p in rows], "settings": access.get_settings(ws)}


@router.post("/people")
def post_person(body: PersonBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return _run(access.invite, principal, body.email, first_name=body.first_name.strip(), last_name=body.last_name.strip(),
                run_groups=body.run_groups, build_groups=body.build_groups, reason=body.confirm_text, admin=body.admin)


@router.post("/people/{email}/make-admin")
def post_make_admin(email: str, request: Request, body: RevokeBody | None = None) -> dict[str, Any]:
    return _run(access.make_admin, _admin(request), email, body.confirm_text if body else "")


@router.post("/people/{email}/remove-admin")
def post_remove_admin(email: str, body: RemoveAdminBody, request: Request) -> dict[str, Any]:
    return _run(access.remove_admin, _admin(request), email, body.run_groups, body.build_groups, body.confirm_text)


@router.patch("/people/{email}")
def patch_person(email: str, body: PersonPatch, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return _run(access.update_person, principal, email, body.model_dump(exclude_unset=True))


@router.post("/people/{email}/revoke")
def post_revoke_person(email: str, request: Request, body: RevokeBody | None = None) -> dict[str, Any]:
    return _run(access.revoke, _admin(request), email, body.confirm_text if body else "")


@router.post("/people/{email}/reinvite")
def post_reinvite_person(email: str, request: Request) -> dict[str, Any]:
    return _run(access.reinvite, _admin(request), email)


@router.post("/people/{email}/reassign")
def post_reassign_person(email: str, body: ReassignBody, request: Request) -> dict[str, Any]:
    return _run(access.reassign, _admin(request), email, body.to_email)


@router.get("/people/{email}/devices")
def get_person_devices(email: str, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return {"devices": agent_auth.list_devices(principal.workspace_id, access.normalize_email(email))}


@router.delete("/people/{email}/devices/{token_id}")
def delete_person_device(email: str, token_id: str, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    if not agent_auth.revoke_device(principal.workspace_id, access.normalize_email(email), token_id):
        raise HTTPException(status_code=404, detail="device_not_found")
    return {"removed": True}


def _last_run(workspace_id: str, group_id: str) -> dict[str, float]:
    """user_id -> newest run time of a skill released to this group (this and last month's audit lines)."""
    from app.api.skillpack_storage import list_known_skills
    from app.services import saas

    skills = {k["skill_slug"] for k in list_known_skills(workspace_dir_slug(workspace_id))
              if str(k.get("released_group_id") or k.get("group_id") or "") == group_id}
    now = time.time()
    out: dict[str, float] = {}
    for month in {time.strftime("%Y-%m", time.gmtime(now)), time.strftime("%Y-%m", time.gmtime(now - 31 * 86400))}:
        for e in saas.audit_month(workspace_id, month):
            if e.get("action") in ("run_started", "run_finished") and (e.get("metadata") or {}).get("skill") in skills:
                out[str(e.get("user_id"))] = max(out.get(str(e.get("user_id")), 0.0), float(e.get("created_at") or 0))
    return out


def _members(workspace_id: str, group_id: str) -> dict[str, Any]:
    last = _last_run(workspace_id, group_id)
    members = []
    for email, perms in sorted(access.get_group_access(workspace_id, group_id).items()):
        row = access.get_person(workspace_id, email)
        if row is None or row.get("org_admin"):
            continue
        at = last.get(row.get("user_id") or "")
        members.append({"email": email, "name": row.get("name") or "", "role": "build" if "create" in perms else "run",
                        "last_run_at": int(at * 1000) if at else None})
    return {"group_id": group_id, "members": members}


@router.get("/groups/{group_id}/access")
def get_group_access(group_id: str, request: Request) -> dict[str, Any]:
    return _members(_admin(request).workspace_id, group_id)


@router.put("/groups/{group_id}/access/{email}")
def put_member_role(group_id: str, email: str, body: MemberRoleBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    _run(access.set_member_role, principal, group_id, email, body.role)
    add_audit_event(principal, "group_access_change", resource_type="group", resource_id=group_id,
                    metadata={"email": access.normalize_email(email), "role": body.role, "reason": body.confirm_text})
    return _members(principal.workspace_id, group_id)


@router.put("/groups/{group_id}/access")
def put_group_access(group_id: str, body: GroupAccessBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    unknown = [
        e for e in body.members
        if access.get_person(principal.workspace_id, e) is None
    ]
    if unknown:
        raise HTTPException(status_code=400, detail="person_not_found")
    members = access.set_group_access(principal.workspace_id, group_id, body.members)
    for e in members:
        access.sync_roles(principal.workspace_id, e)
    add_audit_event(principal, "group_access_change", resource_type="group", resource_id=group_id,
                    metadata={"members": members})
    return {"group_id": group_id, "members": members}


@router.put("/access/settings")
def put_access_settings(body: AccessSettingsBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return access.save_settings(principal.workspace_id, body.model_dump(exclude_unset=True))


# ── This computer signs in as the person (Conxa app) ────────────────────────


@router.post("/computer-sign-in")
def post_computer_sign_in(body: ComputerSignInBody, request: Request) -> dict[str, Any]:
    """The signed-in app asks for the token this computer downloads the person's workflows with.

    No code to confirm: the caller already proved who they are. A person with no group they may run
    gets a token too, and an empty list, so nothing has to be repeated once the admin grants one.
    """
    principal = current_principal(request)
    me = _run(access.me, principal)
    if me["status"] == "none":
        raise entitlement_http_error(EntitlementError("not_invited", 403))
    if me["status"] != "active":
        raise entitlement_http_error(EntitlementError("agent_access_denied", 403))
    slug = workspace_dir_slug(principal.workspace_id)
    email = me["email"] or principal.user_id
    ws = principal.workspace_id
    with _locked_store(f"computers:{ws}"):
        limit = access.limits_for(ws).get("computers")
        if (body.install_id not in agent_auth.computers(ws) and settings.entitlements_enforce_computers
                and limit is not None and agent_auth.computer_count(ws) >= int(limit)):
            notices.add(ws, "computer_limit", "A new computer could not sign in: your company has used all its computers.",
                        "/fleet?tab=computers", "computer_limit")
            raise entitlement_http_error(EntitlementError("computer_limit", 409))
        token = agent_auth.issue(
            slug=slug, workspace_id=ws, email=email, user_id=principal.user_id,
            admin=me["is_admin"], install_id=body.install_id, device_name=body.device_name,
            machine=request.headers.get("x-conxa-machine", "")[:128],
        )
    api_base = publish_routes._api_base(request)
    stored = db_get("tracking_tokens", slug)
    tracking_token = (stored or {}).get("token") or publish_routes._tracking_token(
        slug, principal.workspace_id, "computer", principal.user_id
    )
    return {
        "workspace_id": slug,
        "email": email,
        "token": token,
        "plan": plan_status(ws),
        "sync_endpoint": f"{api_base}{sync_delta_path(slug)}",
        "tracking": {
            "enabled": True,
            "tracking_url": f"{api_base}/api/v1/workflows/{DEFAULT_GENERATION}/{slug}/tracking/events",
            "tracking_token": tracking_token,
            "workspace_id": slug,
            "schema_version": 1,
            "protocol_version": 1,
        },
    }



