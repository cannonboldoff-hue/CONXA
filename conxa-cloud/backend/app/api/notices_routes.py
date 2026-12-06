"""The admin's bell on the dashboard. Admin only: a token with a client_id is never admin."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app.api.deps import current_principal
from app.services import notices
from app.services.rbac import require_admin

router = APIRouter(tags=["notifications"])


class ReadBody(BaseModel):
    ids: list[str] | None = Field(default=None, max_length=200)  # None = mark everything read


@router.get("/notifications")
def get_notifications(request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    return notices.listing(principal.workspace_id, principal.user_id)


@router.post("/notifications/read")
def post_notifications_read(body: ReadBody, request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    return notices.mark_read(principal.workspace_id, principal.user_id, body.ids)
