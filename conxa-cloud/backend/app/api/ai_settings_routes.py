"""Building AI and Running AI: set by the admin, read by signed-in company computers."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.api.deps import current_principal, entitlement_http_error
from app.services import access, ai_gateway, ai_settings, mailer
from app.services.entitlements import EntitlementError
from app.services.rbac import require_admin
from app.services.saas import add_audit_event

router = APIRouter(prefix="/workspace/ai", tags=["ai-settings"])


class AiSettingBody(BaseModel):
    source: str = Field(..., pattern="^(conxa|company)$")
    endpoint: str = Field(default="", max_length=512)
    model: str = Field(default="", max_length=256)
    vision_model: str = Field(default="", max_length=256)
    api_key: str = Field(default="", max_length=2048)
    auth: str = Field(default="bearer", pattern="^(bearer|api_key_header|conxa_ticket)$")
    video: str = Field(default="skip", pattern="^(skip|conxa)$")
    chat_local: bool = False
    chat_fallback: str = Field(default="running_ai", pattern="^(running_ai|none)$")


@router.get("")
def get_ai_settings(request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    return ai_settings.describe(principal.workspace_id)


class AlertsBody(BaseModel):
    scheduled_stop_email: bool | None = None
    share_failure_shape: bool | None = None


@router.get("/alerts")
def get_alerts(request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    return {"scheduled_stop_email": mailer.emails_on(principal.workspace_id),
            "share_failure_shape": mailer.shares_failure_shape(principal.workspace_id)}


@router.put("/alerts")
def put_alerts(body: AlertsBody, request: Request) -> dict[str, Any]:
    """Whether a stopped scheduled run is emailed to the person whose computer ran it. Default on."""
    principal = current_principal(request)
    require_admin(principal)
    if body.scheduled_stop_email is not None:
        mailer.set_emails(principal.workspace_id, body.scheduled_stop_email)
    if body.share_failure_shape is not None:
        mailer.set_failure_shape(principal.workspace_id, body.share_failure_shape)
        add_audit_event(principal, "failure_shape_consent", resource_type="workspace", resource_id=principal.workspace_id,
                        metadata={"on": body.share_failure_shape})
    return {"scheduled_stop_email": mailer.emails_on(principal.workspace_id),
            "share_failure_shape": mailer.shares_failure_shape(principal.workspace_id)}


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


class TicketBody(BaseModel):
    job: str = Field(..., pattern="^(building|running)$")


@router.post("/gateway-ticket")
def gateway_ticket(body: TicketBody, request: Request) -> dict[str, Any]:
    """A short-lived ticket for the company's gateway, for the desktop app only."""
    principal = current_principal(request)
    if not access.is_local(principal) and principal.client != "studio":
        raise HTTPException(status_code=403, detail="desktop_app_required")
    try:
        if access.is_revoked(principal):
            raise EntitlementError("account_revoked", 401)
        if body.job == "building":
            access.require_builder(principal)
        elif not access.may_run(principal, principal.workspace_id):
            raise EntitlementError("run_not_permitted", 403)
        return ai_gateway.issue(principal, body.job)
    except EntitlementError as exc:
        raise entitlement_http_error(exc) from exc
    except ai_gateway.GatewayError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.code) from exc


gateway_router = APIRouter(prefix="/ai-gateway", tags=["ai-gateway"])


class VerifyBody(BaseModel):
    ticket: str = Field(..., max_length=2048)


@gateway_router.post("/verify")
def verify_ticket(body: VerifyBody) -> dict[str, Any]:
    """For the company's gateway: who is behind this ticket. Open on purpose: the signed ticket is the proof."""
    try:
        return ai_gateway.verify(body.ticket)
    except ai_gateway.GatewayError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.code) from exc


audit_router = APIRouter(prefix="/audit", tags=["audit"])


class AiJobBody(BaseModel):
    """Names and counts only: never a prompt, a reply, a typed value or a page."""

    job: str = Field(..., pattern="^(compile|edit|chat|list_match|ai_fix)$")
    source: str = Field(..., pattern="^(conxa|company|gateway|local)$")
    model: str = Field(default="", max_length=128, pattern=r"^[A-Za-z0-9._:/ -]*$")
    calls: int = Field(default=1, ge=0, le=100000)
    workflow_id: str = Field(default="", max_length=64, pattern=r"^[A-Za-z0-9_-]*$")
    started_at: int = Field(default=0, ge=0)   # when the AI was first asked; the line itself is written later (BUG-13)


@audit_router.post("/ai-jobs")
def record_ai_job(body: AiJobBody, request: Request) -> dict[str, Any]:
    """The desktop app reports which AI did a finished job, so the audit trail can answer "did it leave the company"."""
    principal = current_principal(request)
    if not access.is_local(principal) and principal.client != "studio":
        raise HTTPException(status_code=403, detail="desktop_app_required")
    add_audit_event(
        principal, "ai_job", resource_type="workflow" if body.workflow_id else "workspace",
        resource_id=body.workflow_id or principal.workspace_id,
        metadata={k: v for k, v in body.model_dump().items() if v not in ("", None) and not (k == "started_at" and not v)},
    )
    return {"ok": True}
