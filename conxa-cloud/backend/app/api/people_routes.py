"""People, roles, licences, group permissions, and agent device sign-in.

Admin routes need the dashboard (``require_admin``). ``/me`` lives in ``product_routes``.
The two ``/agent-auth`` start/token routes are public: an installed runtime has no session.
``/computer-sign-in`` needs the signed-in person.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.config import settings
from conxa_core.db import db_get
from conxa_core.sync_paths import DEFAULT_GENERATION, sync_delta_path
from conxa_core.workspace import workspace_dir_slug

from app.api import publish_routes
from app.api.deps import current_principal, entitlement_http_error
from app.services.saas import add_audit_event
from app.services import access, agent_auth
from app.services.entitlements import EntitlementError
from app.services.rbac import require_admin
from app.services.saas import Principal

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


class ComputerSignInBody(BaseModel):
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
    if me["status"] != "active":
        raise entitlement_http_error(EntitlementError("agent_access_denied", 403))
    slug = workspace_dir_slug(principal.workspace_id)
    email = me["email"] or principal.user_id
    token = agent_auth.issue(
        slug=slug, workspace_id=principal.workspace_id, email=email, user_id=principal.user_id,
        admin=me["is_admin"], install_id=body.install_id, device_name=body.device_name,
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
