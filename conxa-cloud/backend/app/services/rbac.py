from __future__ import annotations

from fastapi import HTTPException

from app.services.saas import Principal


def require_admin(principal: Principal) -> None:
    """Org admin/owner signed in through the dashboard. A desktop app's token is never enough."""
    if principal.role not in ("admin", "owner") or principal.client != "dashboard":
        raise HTTPException(status_code=403, detail="admin_role_required")
