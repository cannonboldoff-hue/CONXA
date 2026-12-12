"""The one place that talks to the Clerk Backend API.

Conxa never stores or emails a password: Clerk sends the invitation, holds the
password, runs reset and keeps the session. Every call here returns ``None`` /
``False`` when ``CLERK_SECRET_KEY`` is unset or Clerk cannot be reached, so
callers decide what "could not check" means.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import quote, urlencode

from conxa_core.config import settings

logger = logging.getLogger(__name__)

_BASE = "https://api.clerk.com/v1"
# Clerk's edge rejects urllib's default agent.
_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/124.0.0.0 Safari/537.36"
)


def configured() -> bool:
    return bool(str(settings.clerk_secret_key or "").strip())


def _request(method: str, path: str, body: dict[str, Any] | None = None, timeout: float = 8) -> Any | None:
    """Parsed JSON, or None on any failure (logged)."""
    if not configured():
        return None
    req = urllib.request.Request(
        f"{_BASE}{path}",
        method=method,
        data=json.dumps(body).encode("utf-8") if body is not None else None,
    )
    req.add_header("Authorization", f"Bearer {settings.clerk_secret_key.strip()}")
    req.add_header("User-Agent", _USER_AGENT)
    req.add_header("Accept", "application/json")
    if body is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        try:
            detail = exc.read().decode("utf-8", errors="replace")[:300]
        except Exception:  # noqa: BLE001
            detail = ""
        logger.error("clerk_api %s %s -> HTTP %s %s", method, path.split("?")[0], exc.code, detail)
    except Exception as exc:  # noqa: BLE001
        logger.error("clerk_api %s %s failed: %s", method, path.split("?")[0], exc)
    return None


def create_organization(name: str, created_by: str) -> str | None:
    """A new company in Clerk with this person as its admin. The organisation id, or None when Clerk could not do it."""
    data = _request("POST", "/organizations", {"name": name, "created_by": created_by})
    return str(data.get("id")) if isinstance(data, dict) and data.get("id") else None


def user_memberships(user_id: str) -> list[dict[str, Any]] | None:
    data = _request("GET", f"/users/{quote(user_id, safe='')}/organization_memberships?limit=100", timeout=5)
    if not isinstance(data, dict):
        return None
    return [m for m in data.get("data", []) if isinstance(m, dict)]


def org_members(org_id: str) -> list[dict[str, str]] | None:
    """``[{user_id, email, name, role}]`` for every member of an organization."""
    out: list[dict[str, str]] = []
    offset = 0
    while True:
        data = _request("GET", f"/organizations/{quote(org_id, safe='')}/memberships?limit=100&offset={offset}")
        if not isinstance(data, dict):
            return None
        rows = data.get("data") or []
        for m in rows:
            info = (m or {}).get("public_user_data") or {}
            email = str(info.get("identifier") or "").strip().lower()
            if "@" not in email:
                email = primary_email(str(info.get("user_id") or "")) or ""
            if not email:
                continue
            name = " ".join(p for p in (info.get("first_name"), info.get("last_name")) if p)
            out.append({
                "user_id": str(info.get("user_id") or ""),
                "email": email,
                "name": name,
                "role": str(m.get("role") or ""),
            })
        offset += len(rows)
        if not rows or offset >= int(data.get("total_count") or 0):
            return out


def admin_org_ids(email: str) -> set[str] | None:
    """Organizations where this email is an admin in Clerk. Empty when the email has no Clerk account; None when Clerk could not answer."""
    data = _request("GET", "/users?" + urlencode({"email_address": email}))
    if not isinstance(data, list):
        return None
    if not data:
        return set()
    rows = user_memberships(str(data[0].get("id") or ""))
    if rows is None:
        return None
    return {str((m.get("organization") or {}).get("id") or "") for m in rows if m.get("role") == "org:admin"}


def primary_email(user_id: str) -> str | None:
    if not user_id:
        return None
    data = _request("GET", f"/users/{quote(user_id, safe='')}")
    if not isinstance(data, dict):
        return None
    primary = data.get("primary_email_address_id")
    addresses = data.get("email_addresses") or []
    for row in addresses:
        if row.get("id") == primary:
            return str(row.get("email_address") or "").lower() or None
    return str(addresses[0].get("email_address") or "").lower() or None if addresses else None


def find_user_id(email: str) -> str | None:
    data = _request("GET", "/users?" + urlencode({"email_address": email}))
    if isinstance(data, list) and data:
        return str(data[0].get("id") or "") or None
    return None


def invite_org_member(org_id: str, email: str, inviter_user_id: str, redirect_url: str, role: str = "org:member") -> str | None:
    """Organization invitation (Builders, or a co-admin with ``org:admin``). Returns the invitation id when Clerk sent the email."""
    data = _request(
        "POST",
        f"/organizations/{quote(org_id, safe='')}/invitations",
        {"email_address": email, "inviter_user_id": inviter_user_id, "role": role,
         "redirect_url": redirect_url},
    )
    return str(data.get("id") or "") or None if isinstance(data, dict) else None


def revoke_org_invitation(org_id: str, invitation_id: str) -> bool:
    """Cancel a pending organization invitation, so it can no longer be accepted."""
    return _request(
        "POST", f"/organizations/{quote(org_id, safe='')}/invitations/{quote(invitation_id, safe='')}/revoke", {}
    ) is not None


def set_org_role(org_id: str, user_id: str, role: str) -> bool:
    """Make a person ``org:admin`` or ``org:member``. A run-only person has no membership yet, so it is created."""
    base = f"/organizations/{quote(org_id, safe='')}/memberships"
    if _request("PATCH", f"{base}/{quote(user_id, safe='')}", {"role": role}) is not None:
        return True
    return _request("POST", base, {"user_id": user_id, "role": role}) is not None


def invite_instance_user(email: str, redirect_url: str) -> str | None:
    """Application invitation (Execute and agent people: no organization membership)."""
    data = _request(
        "POST", "/invitations",
        {"email_address": email, "redirect_url": redirect_url, "notify": True, "ignore_existing": True},
    )
    return str(data.get("id") or "") or None if isinstance(data, dict) else None


def revoke_sessions(user_id: str) -> bool:
    data = _request("GET", "/sessions?" + urlencode({"user_id": user_id, "status": "active"}))
    rows = data if isinstance(data, list) else (data or {}).get("data") if isinstance(data, dict) else None
    if rows is None:
        return False
    ok = True
    for row in rows:
        ok = _request("POST", f"/sessions/{quote(str(row.get('id') or ''), safe='')}/revoke") is not None and ok
    return ok


def remove_org_member(org_id: str, user_id: str) -> bool:
    return _request(
        "DELETE", f"/organizations/{quote(org_id, safe='')}/memberships/{quote(user_id, safe='')}"
    ) is not None
