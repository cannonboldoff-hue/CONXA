"""Shared FastAPI dependencies and error mappers for the API routers.

Centralizes the request-to-``Principal`` resolution and the entitlement
error-to-HTTP mapping that were previously copy-pasted across routers.
"""

from __future__ import annotations

from fastapi import HTTPException, Request

from conxa_core.workspace import workspace_dir_slug

from app.services import agent_auth, access, clerk_api
from app.services.entitlements import EntitlementError
from app.services.saas import Principal, ensure_principal, principal_from_request


def current_principal(request: Request) -> Principal:
    """Resolve the caller's ``Principal`` and persist its identity.

    Usable both as a FastAPI dependency (``Depends(current_principal)``) and as
    a plain helper (``current_principal(request)``).

    A person the admin revoked is refused on every request, before anything is
    written. The computer limit is checked only when a computer signs in
    (``POST /computer-sign-in``), never here.
    """
    principal = principal_from_request(request)
    if principal.auth_provider == "clerk" and principal.client != "dashboard" and principal.workspace_id.startswith("personal_"):
        principal = access.with_home_workspace(principal)   # unchanged when the email is on no roster
    if principal.auth_provider == "clerk" and principal.client == "dashboard":
        email = access.email_for(principal)
        if principal.workspace_id.startswith("personal_") and email:
            # An email the admin made admin is that company's admin even when the sign-in has not joined its Clerk
            # organisation yet (a pending invitation): same company, same profile, never the onboarding form.
            home = access.home_workspace(email)
            if home and home[1]:
                principal = access.with_home_workspace(principal)
                # Join the Clerk company: the page can only open a company the person belongs to. Not tied to the
                # row's status: an earlier sign-in may have made the row active without joining.
                clerk_api.set_org_role(principal.workspace_id, principal.user_id, "org:admin")
                access.person_for(principal)   # first sign-in binds the invited row
        if access.is_admin(principal) and principal.workspace_id.startswith("org_"):
            if email:
                access.note_admin(principal)   # admin wins over any roster row elsewhere
        elif access.is_employee_email(email):
            raise HTTPException(status_code=403, detail="employee_email")
    if access.is_revoked(principal):
        raise HTTPException(status_code=401, detail="account_revoked")
    ensure_principal(principal)
    headers = getattr(request, "headers", None) or {}
    if install := headers.get("x-conxa-install", "")[:96]:
        agent_auth.note_app(principal.workspace_id, install, headers.get("x-conxa-app-version", ""))
    return principal


def own_workspace_slug(principal: Principal, path_value: str) -> str:
    """A company id taken from a URL must be the caller's own workspace (id or slug form). Returns the slug."""
    own = workspace_dir_slug(principal.workspace_id)
    if path_value not in (principal.workspace_id, own):
        raise HTTPException(status_code=403, detail="workspace_forbidden")
    return own


def check_builder(principal: Principal) -> None:
    """Builder role (or dashboard admin), as an HTTP error."""
    try:
        access.require_builder(principal)
    except EntitlementError as exc:
        raise entitlement_http_error(exc) from exc


def check_group_perm(principal: Principal, group_id: str, perm: str) -> None:
    try:
        access.require_group_perm(principal, group_id, perm)
    except EntitlementError as exc:
        raise entitlement_http_error(exc) from exc


def entitlement_http_error(exc: Exception) -> HTTPException:
    """Map an entitlements-service failure to its HTTP response.

    ``EntitlementError`` carries an explicit status/code; any other failure is
    reported as a 503 so a transient store outage never leaks a 500.
    """
    if isinstance(exc, HTTPException):
        return exc  # e.g. a 402 from the plan: keep it, never a 503
    if isinstance(exc, EntitlementError):
        return HTTPException(status_code=exc.status_code, detail=exc.code)
    return HTTPException(status_code=503, detail="entitlements_unavailable")
