from __future__ import annotations

from fastapi import HTTPException

from app.services.saas import Principal


def require_admin(principal: Principal) -> None:
    """Org admin/owner signed in through the dashboard. A desktop app's token is never enough."""
    if principal.role not in ("admin", "owner") or principal.client != "dashboard":
        raise HTTPException(status_code=403, detail="admin_role_required")
    from app.services import access  # access sits beside this module; import here to avoid a cycle

    if principal.auth_provider == "clerk" and not access.profile_complete(principal.workspace_id):
        raise HTTPException(status_code=403, detail="profile_incomplete")
