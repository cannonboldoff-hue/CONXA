"""People, roles, licences, group permissions, and agent device sign-in.

Admin routes need the dashboard (``require_admin``). ``/me`` is for any signed-in caller.
The two ``/agent-auth`` start/token routes are public: an installed runtime has no session.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.config import settings
from conxa_core.db import db_get
from conxa_core.workspace import workspace_dir_slug

from app.api.deps import current_principal, entitlement_http_error
from app.services import access, agent_auth
from app.services.entitlements import EntitlementError, execute_chat_access_for
from app.services.rbac import require_admin
from app.services.saas import Principal, principal_from_request

router = APIRouter(tags=["people"])


class PersonBody(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    name: str = Field(default="", max_length=128)
    roles: dict[str, bool] = Field(default_factory=dict)
    groups: dict[str, list[str]] = Field(default_factory=dict)


class PersonPatch(BaseModel):
    name: str | None = Field(default=None, max_length=128)
    roles: dict[str, bool] | None = None
    ai_monthly_limit: int | None = Field(default=None, ge=0)
    channel_limits: dict[str, int | None] | None = None


class ReassignBody(BaseModel):
    to_email: str = Field(..., min_length=3, max_length=320)


class GroupAccessBody(BaseModel):
    members: dict[str, list[str]] = Field(default_factory=dict)


class AccessSettingsBody(BaseModel):
    require_agent_sign_in: bool | None = None
    channel_limits: dict[str, int | None] | None = None


class AgentStartBody(BaseModel):
    slug: str = Field(..., min_length=1, max_length=128)
    sync_token: str = Field(default="", max_length=256)
    install_id: str = Field(..., min_length=1, max_length=96)
    device_name: str = Field(default="", max_length=128)


class AgentTokenBody(BaseModel):
    device_code: str = Field(..., min_length=1, max_length=256)


class AgentCodeBody(BaseModel):
    user_code: str = Field(..., min_length=4, max_length=16)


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


@router.get("/me")
def get_me(request: Request) -> dict[str, Any]:
    """What the signed-in person may do here. Build Studio and Execute call it after sign-in."""
    return _run(access.me, current_principal(request))


@router.get("/people")
def get_people(request: Request) -> dict[str, Any]:
    principal = _admin(request)
    workspace_id = principal.workspace_id
    limits = access.limits_for(workspace_id)
    acl = {p["email"]: access.groups_for_email(workspace_id, p["email"]) for p in access.list_people(workspace_id)}
    return {
        "people": [
            {**p, "groups": acl.get(p["email"], {}), "devices": len(agent_auth.list_devices(workspace_id, p["email"]))}
            for p in access.list_people(workspace_id)
        ],
        "seats": {
            "builder": {"used": access.builder_count(workspace_id), "limit": limits.get("seats")},
            "execute": {"used": access.execute_license_count(workspace_id), "limit": limits.get("execute_seats")},
        },
        "settings": access.get_settings(workspace_id),
    }


@router.post("/people")
def post_person(body: PersonBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return _run(access.invite, principal, body.email, name=body.name, roles=body.roles, groups=body.groups)


@router.patch("/people/{email}")
def patch_person(email: str, body: PersonPatch, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return _run(access.update_person, principal, email, body.model_dump(exclude_unset=True))


@router.post("/people/{email}/revoke")
def post_revoke_person(email: str, request: Request) -> dict[str, Any]:
    return _run(access.revoke, _admin(request), email)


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


@router.get("/groups/{group_id}/access")
def get_group_access(group_id: str, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return {"group_id": group_id, "members": access.get_group_access(principal.workspace_id, group_id)}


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
    return {"group_id": group_id, "members": members}


@router.put("/access/settings")
def put_access_settings(body: AccessSettingsBody, request: Request) -> dict[str, Any]:
    principal = _admin(request)
    return access.save_settings(principal.workspace_id, body.model_dump(exclude_unset=True))


# ── Execute catalog ─────────────────────────────────────────────────────────


@router.get("/execute/catalog")
def get_execute_catalog(request: Request, workspace_id: str) -> dict[str, Any]:
    """The workflows this person may run in Conxa Execute for one workspace."""
    from app.api.skillpack_storage import list_known_skills

    principal = principal_from_request(request)
    slug = workspace_dir_slug(workspace_id)
    if principal.auth_provider != "clerk":
        return {"all": True, "skills": []}
    own = workspace_id == principal.workspace_id
    if own and access.is_org_admin(principal):
        return {"all": True, "skills": []}
    if not own and not execute_chat_access_for(principal.user_id, workspace_id):
        raise HTTPException(status_code=403, detail="execute_context_not_available")
    email = access.email_for(principal)
    row = access.get_person(workspace_id, email) if email else None
    if row is None:
        # No roster yet for this workspace (nothing has been assigned): keep today's behaviour for members.
        if not access.list_people(workspace_id):
            return {"all": True, "skills": []}
        return {"all": False, "skills": []}
    allowed = {g for g, perms in access.groups_for_email(workspace_id, email).items() if "run" in perms}
    skills = [
        r["skill_slug"] for r in list_known_skills(slug)
        if (r.get("released_group_id") or r.get("group_id") or access.DEFAULT_GROUP_ID) in allowed
    ]
    return {"all": False, "skills": sorted(skills)}


# ── Agent device sign-in ────────────────────────────────────────────────────


@router.post("/agent-auth/start")
def post_agent_start(body: AgentStartBody) -> dict[str, Any]:
    """Public. The installer's own sync token says which workspace this machine belongs to."""
    stored = db_get("sync_tokens", body.slug)
    if settings.auth_required:
        if not isinstance(stored, dict) or stored.get("token") != body.sync_token or not body.sync_token:
            raise HTTPException(status_code=401, detail="invalid_sync_token")
    workspace_id = str((stored or {}).get("workspace_id") or body.slug)
    out = _run(
        agent_auth.start,
        slug=body.slug, workspace_id=workspace_id, install_id=body.install_id, device_name=body.device_name,
    )
    out["verify_url"] = f"{settings.app_url.rstrip('/')}/connect?code={out['user_code']}"
    return out


@router.post("/agent-auth/token")
def post_agent_token(body: AgentTokenBody) -> dict[str, Any]:
    """Public. Polled by the runtime until the person confirms the code."""
    return _run(agent_auth.exchange, body.device_code)


def _approver(principal: Principal, workspace_id: str) -> tuple[str, bool]:
    """``(email, is_admin)`` if this signed-in person may connect a device to ``workspace_id``."""
    admin = principal.workspace_id == workspace_id and access.is_admin(principal)
    access.ensure_migrated(workspace_id)
    email = access.email_for(principal)
    if admin:
        return email or principal.user_id, True
    row = access.get_person(workspace_id, email) if email else None
    if row is None or row.get("status") == "revoked":
        raise EntitlementError("agent_access_denied", 403)
    if not any("run" in perms for perms in access.groups_for_email(workspace_id, email).values()):
        raise EntitlementError("agent_no_groups", 403)
    return email, False


@router.get("/agent-auth/pending")
def get_agent_pending(user_code: str, request: Request) -> dict[str, Any]:
    """What the confirmation page shows before the person clicks."""
    current_principal(request)
    _key, row = _run(agent_auth.pending, user_code)
    return {"user_code": row["user_code"], "device_name": row["device_name"], "company": row["slug"]}


@router.post("/agent-auth/approve")
def post_agent_approve(body: AgentCodeBody, request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    key, row = _run(agent_auth.pending, body.user_code)
    email, admin = _run(_approver, principal, row["workspace_id"])
    _run(agent_auth.approve, key, email=email, user_id=principal.user_id, admin=admin)
    return {"approved": True, "device_name": row["device_name"]}
