"""Building AI and Running AI: set by the admin, read by signed-in company computers."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.api.deps import current_principal, entitlement_http_error
from app.services import access, ai_settings
from app.services.entitlements import EntitlementError
from app.services.rbac import require_admin

router = APIRouter(prefix="/workspace/ai", tags=["ai-settings"])


class AiSettingBody(BaseModel):
    source: str = Field(..., pattern="^(conxa|company)$")
    endpoint: str = Field(default="", max_length=512)
    model: str = Field(default="", max_length=256)
    vision_model: str = Field(default="", max_length=256)
    api_key: str = Field(default="", max_length=2048)
    auth: str = Field(default="bearer", pattern="^(bearer|api_key_header)$")
    video: str = Field(default="skip", pattern="^(skip|conxa)$")


@router.get("")
def get_ai_settings(request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    return ai_settings.describe(principal.workspace_id)


@router.get("/computer")
def get_for_computer(request: Request) -> dict[str, Any]:
    """With keys, for the desktop app only: building to a Builder, running to anyone on the team."""
    principal = current_principal(request)
    local = access.is_local(principal)
    if not local and principal.client != "studio":
        raise HTTPException(status_code=403, detail="desktop_app_required")
    try:
        if access.is_revoked(principal):
            raise EntitlementError("account_revoked", 401)
        row = None if local else access.person_for(principal)
        if not (local or access.is_org_admin(principal) or (row and row.get("status") == "active")):
            raise EntitlementError("account_not_member", 403)
        jobs = ["running"]
        try:
            access.require_builder(principal)
            jobs.insert(0, "building")
        except EntitlementError as exc:
            if exc.code != "builder_seat_required":
                raise
        return {job: ai_settings.for_computer(principal.workspace_id, job) for job in jobs}
    except EntitlementError as exc:
        raise entitlement_http_error(exc) from exc
    except ai_settings.AiSettingsError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.code) from exc


@router.put("/{job}")
def put_ai_setting(job: str, body: AiSettingBody, request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    try:
        return ai_settings.save(principal, job, body.model_dump())
    except ai_settings.AiSettingsError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.code) from exc
